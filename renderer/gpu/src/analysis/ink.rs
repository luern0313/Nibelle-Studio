//! Dark-core evidence is computed in native image space, before applying the mask.
use super::rounded;
use image::{GrayImage, Rgb, RgbImage};
use serde_json::{json, Value};

const HALO: u32 = 20;
const PAD: usize = 12;

#[derive(Clone, Copy)]
struct Sample {
    at: Pt, // row, column in the expanded region
    angle: f32,
    coherence: f32,
}

#[derive(Clone, Copy, PartialEq)]
enum Match {
    Background,
    Found,
    Missing,
    WrongAngle,
}

impl Match {
    fn missed(self) -> bool {
        matches!(self, Self::Missing | Self::WrongAngle)
    }
}

struct Window {
    x: u32,
    y: u32,
    width: usize,
    height: usize,
}

impl Window {
    fn index(&self, x: u32, y: u32) -> usize {
        (y - self.y) as usize * self.width + (x - self.x) as usize
    }

    // The three-pixel elliptical dilation is a cross. A wrong angle takes
    // precedence over an extra mark, which in turn covers a missing mark.
    fn overlay(&self, i: usize, a: &[Match], b: &[Match], color: Rgb<u8>) -> Rgb<u8> {
        let x = i % self.width;
        let y = i / self.width;
        let cross = [
            i,
            i - usize::from(x > 0),
            i + usize::from(x + 1 < self.width),
            i - self.width * usize::from(y > 0),
            i + self.width * usize::from(y + 1 < self.height),
        ];
        if cross.iter().any(|&p| a[p] == Match::WrongAngle) {
            Rgb([209, 133, 12])
        } else if cross.iter().any(|&p| b[p].missed()) {
            Rgb([0, 123, 159])
        } else if cross.iter().any(|&p| a[p].missed()) {
            Rgb([202, 35, 67])
        } else {
            Rgb(color.0.map(|v| (v as f32 * 0.55 + 112.) as u8))
        }
    }

    fn correspondence(&self, source: &[Sample], target: &mut [Sample]) -> Vec<Match> {
        let tree = (!target.is_empty()).then(|| Neighbors::new(target));
        let mut map = vec![Match::Background; self.width * self.height];
        for point in source {
            let [row, col] = point.at;
            let result = &mut map[row as usize * self.width + col as usize];
            *result = Match::Missing;
            let Some(kd) = &tree else { continue };
            for other in kd.near(point.at) {
                let delta = (point.angle - other.angle).abs();
                if point.coherence <= 0.35
                    || other.coherence <= 0.35
                    || delta.min(std::f32::consts::PI - delta) < 32_f64.to_radians() as f32
                {
                    *result = Match::Found;
                    break;
                }
                *result = Match::WrongAngle;
            }
        }
        map
    }
}

pub(super) fn ink_comparison(
    reference: &RgbImage,
    candidate: &RgbImage,
    region: [u32; 4],
    mask: &GrayImage,
) -> Result<(Value, RgbImage), String> {
    let [x, y, w, h] = region;
    let (width, height) = reference.dimensions();
    if candidate.dimensions() != reference.dimensions()
        || mask.dimensions() != reference.dimensions()
    {
        return Err("墨迹比较需要尺寸相同的参考图、画稿与蒙版".into());
    }
    if w == 0 || h == 0 || w > width.saturating_sub(x) || h > height.saturating_sub(y) {
        return Err("墨迹比较区域超出原图".into());
    }
    let (left, top) = (x.saturating_sub(HALO), y.saturating_sub(HALO));
    let window = Window {
        x: left,
        y: top,
        width: ((x + w).saturating_add(HALO).min(width) - left) as usize,
        height: ((y + h).saturating_add(HALO).min(height) - top) as usize,
    };
    let mut reference_points = evidence(&window, reference, mask);
    let mut candidate_points = evidence(&window, candidate, mask);
    let found = window.correspondence(&reference_points, &mut candidate_points);
    let supported = window.correspondence(&candidate_points, &mut reference_points);
    let (mut samples, mut drawn, mut missing, mut extra, mut angles) =
        (0usize, 0usize, 0usize, 0usize, 0usize);
    let overlay = RgbImage::from_fn(w, h, |dx, dy| {
        let (col, row) = (x + dx, y + dy);
        let i = window.index(col, row);
        samples += usize::from(found[i] != Match::Background);
        drawn += usize::from(supported[i] != Match::Background);
        missing += usize::from(found[i].missed());
        extra += usize::from(supported[i].missed());
        angles += usize::from(found[i] == Match::WrongAngle);
        window.overlay(i, &found, &supported, *candidate.get_pixel(col, row))
    });
    let fraction = |count: usize, miss: usize| {
        (count != 0).then(|| rounded((count - miss) as f64 / count as f64, 4))
    };
    Ok((
        json!({
            "reference_samples":samples, "drawn_samples":drawn,
            "recall":fraction(samples,missing), "precision":fraction(drawn,extra),
            "missing":missing,"extra":extra,"angle_flags":angles
        }),
        overlay,
    ))
}

// Replicate the halo's edge before filtering and retain only masked skeleton points.
fn evidence(window: &Window, img: &RgbImage, mask: &GrayImage) -> Vec<Sample> {
    let w = window.width + 2 * PAD;
    let h = window.height + 2 * PAD;
    let mut gray = Vec::with_capacity(w * h);
    for y in 0..h {
        let row = window.y + y.saturating_sub(PAD).min(window.height - 1) as u32;
        for x in 0..w {
            let col = window.x + x.saturating_sub(PAD).min(window.width - 1) as u32;
            let [r, g, b] = img.get_pixel(col, row).0.map(u32::from);
            gray.push(((9798 * r + 19235 * g + 3735 * b + 16384) >> 15) as f32);
        }
    }
    let sm = smooth(
        w,
        &gray,
        &[0.53190738, 0.21867366, 0.015194201, 0.00017843505],
    );
    let ridge = ridges(w, &gray, &sm);
    drop(gray);
    let mut xx = Vec::with_capacity(sm.len());
    let mut xy = Vec::with_capacity(sm.len());
    let mut yy = Vec::with_capacity(sm.len());
    for i in 0..sm.len() {
        let (x, y) = (i % w, i / w);
        let top = if y > 0 { i - w } else { i + w };
        let bottom = if y + 1 < h { i + w } else { i - w };
        let pair = |j| {
            let a = if x == 0 { j + 1 } else { j - 1 };
            let b = if x + 1 == w { j - 1 } else { j + 1 };
            (sm[a], sm[b])
        };
        let dx = |j| {
            let (a, b) = pair(j);
            b - a
        };
        let blur = |j: usize| {
            let (a, b) = pair(j);
            (a + b) + 2. * sm[j]
        };
        let gx = (dx(top) + dx(bottom) + 2. * dx(i)) * 0.125;
        let gy = (blur(bottom) - blur(top)) * 0.125;
        xx.push(gx * gx);
        xy.push(gx * gy);
        yy.push(gy * gy);
    }
    drop(sm);
    let blur = |v: Vec<f32>| {
        smooth(
            w,
            &v,
            &[
                0.19947465,
                0.17603576,
                0.12098749,
                0.06475994,
                0.026995959,
                0.008764304,
                0.002215963,
                0.00043634902,
                0.00006691629,
            ],
        )
    };
    let xx = blur(xx);
    let xy = blur(xy);
    let yy = blur(yy);

    let mut samples = Vec::new();
    for y in 0..window.height {
        for x in 0..window.width {
            let i = (y + PAD) * w + x + PAD;
            if ridge[i] == 0 || mask.get_pixel(window.x + x as u32, window.y + y as u32).0[0] == 0 {
                continue;
            }
            let r = xx[i] - yy[i];
            let t = 2. * xy[i];
            samples.push(Sample {
                at: [y as i32, x as i32],
                angle: 0.5 * orientation(t, r),
                coherence: r.hypot(t) / (xx[i] + yy[i] + 1e-6),
            });
        }
    }
    samples
}

// Kernel coefficients measured with cv2.getGaussianKernel(..., CV_32F).
// On the reference Windows x64 machine OpenCV uses AVX2 FMA in batches of eight.
// Use the Windows system CRT used by the pinned Python distribution. MinGW's
// fmaf fallback does not match the fused path with default CPU features.
#[cfg(all(windows, target_env = "gnu"))]
#[link(name = "ucrtbase", kind = "raw-dylib")]
unsafe extern "C" {
    fn fmaf(a: f32, b: f32, c: f32) -> f32;
    fn atan2f(y: f32, x: f32) -> f32;
}

fn fused(a: f32, b: f32, c: f32) -> f32 {
    #[cfg(all(windows, target_env = "gnu"))]
    unsafe {
        fmaf(a, b, c)
    }
    #[cfg(not(all(windows, target_env = "gnu")))]
    a.mul_add(b, c)
}

fn orientation(y: f32, x: f32) -> f32 {
    #[cfg(all(windows, target_env = "gnu"))]
    unsafe {
        atan2f(y, x)
    }
    #[cfg(not(all(windows, target_env = "gnu")))]
    y.atan2(x)
}

fn smooth(w: usize, src: &[f32], weights: &[f32]) -> Vec<f32> {
    let r = weights.len() - 1;
    let h = src.len() / w;
    let reflect = |p: usize, max: usize| {
        let z = p.abs_diff(r);
        if z >= max {
            2 * (max - 1) - z
        } else {
            z
        }
    };
    let mut temp = vec![0.; src.len()];
    let mut out = vec![0.; src.len()];
    let span = w / 8 * 8;
    for (i, p) in temp.iter_mut().enumerate() {
        let (x, y) = (i % w, i / w);
        for k in 0..=r * 2 {
            let v = src[y * w + reflect(x + k, w)];
            let t = weights[k.abs_diff(r)];
            *p = if x < span {
                fused(v, t, *p)
            } else {
                v * t + *p
            };
        }
    }
    for (i, p) in out.iter_mut().enumerate() {
        let (x, y) = (i % w, i / w);
        *p = temp[i] * weights[0];
        for k in 1..=r {
            let v = temp[x + w * reflect(y + r - k, h)] + temp[x + w * reflect(y + r + k, h)];
            *p = if x < span {
                fused(v, weights[k], *p)
            } else {
                v * weights[k] + *p
            };
        }
    }
    out
}

fn ridges(w: usize, gray: &[f32], sm: &[f32]) -> Vec<u8> {
    // Duplicated rounded directions at radius 3 yield the same maximum.
    let offsets = [
        (3, 0),
        (3, 1),
        (2, 2),
        (1, 3),
        (0, 3),
        (-1, 3),
        (-2, 2),
        (-3, 1),
        (5, 0),
        (5, 2),
        (4, 3),
        (3, 4),
        (2, 5),
        (0, 5),
        (-2, 5),
        (-3, 4),
        (-4, 3),
        (-5, 2),
        (8, 0),
        (8, 2),
        (6, 5),
        (5, 6),
        (2, 8),
        (0, 8),
        (-2, 8),
        (-5, 6),
        (-6, 5),
        (-8, 2),
    ];
    let h = sm.len() / w;
    let mut weak = vec![false; sm.len()];
    let mut marked = vec![0; sm.len()];
    let mut seeds = vec![];
    for (i, &v) in gray.iter().enumerate() {
        if v >= 218.0 {
            continue;
        }
        let (x, y) = (i % w, i / w);
        let get = |dx: isize, dy: isize| {
            sm[((y + h).wrapping_add_signed(dy) % h) * w + (x + w).wrapping_add_signed(dx) % w]
        };
        let mut response = 0f32;
        for &(dx, dy) in &offsets {
            response = response.max(get(dx, dy).min(get(-dx, -dy)) - sm[i]);
        }
        if v < 203.0 && response >= 18.0 {
            seeds.push(i);
            marked[i] = 1;
        } else if response >= 8.0 {
            weak[i] = true
        }
    }
    while let Some(i) = seeds.pop() {
        let x = i % w;
        let y = i / w;
        for row in y.saturating_sub(1)..=usize::min(y + 1, h - 1) {
            for col in x.saturating_sub(1)..=usize::min(x + 1, w - 1) {
                let j = row * w + col;
                if weak[j] {
                    weak[j] = false;
                    seeds.push(j);
                    marked[j] = 1;
                }
            }
        }
    }
    skeleton(w, &marked)
}

// Decision masks adapted from scikit-image 0.24.0 _fast_skeletonize.
// Copyright 2009-2022 the scikit-image team. BSD-3-Clause, see NOTICE-ink.txt.
const THIN:[u8;256]=*b"0001001300311013000000002020303300000000300000000000000020003022000000000000000000000000000000002000000020002000300000003000302000310013000000010000000000000001310000000000000020000000000000002313001300000001000000000000000023010001000000003301000022002000";

fn skeleton(w: usize, image: &[u8]) -> Vec<u8> {
    let stride = w + 2;
    let mut pixels = vec![0; (image.len() / w + 2) * stride];
    for (y, row) in image.chunks_exact(w).enumerate() {
        let i = (y + 1) * stride + 1;
        pixels[i..i + w].copy_from_slice(row);
    }
    let mut delete = Vec::new();
    loop {
        let mut changed = false;
        for phase in [1, 2] {
            for (y, row) in image.chunks_exact(w).enumerate() {
                let lo = (y + 1) * stride + 1;
                for i in lo..lo + row.len() {
                    if pixels[i] == 0 {
                        continue;
                    }
                    let a = i - stride;
                    let b = i + stride;
                    let code = pixels[a - 1]
                        | pixels[a] << 1
                        | pixels[a + 1] << 2
                        | pixels[i + 1] << 3
                        | pixels[b + 1] << 4
                        | pixels[b] << 5
                        | pixels[b - 1] << 6
                        | pixels[i - 1] << 7;
                    if (THIN[code as usize] - b'0') & phase != 0 {
                        delete.push(i)
                    }
                }
            }
            changed |= !delete.is_empty();
            for i in delete.drain(..) {
                pixels[i] = 0
            }
        }
        if !changed {
            break;
        }
    }
    pixels
        .chunks_exact(stride)
        .skip(1)
        .take(image.len() / w)
        .flat_map(|row| row[1..1 + w].iter().copied())
        .collect()
}

// Reproduce the order of the SciPy 1.13.1 cKDTree query on Windows x64.
// See NOTICE-ink.txt for SciPy's BSD-3-Clause notice. Distances are squared.
type Pt = [i32; 2];
fn measure(a: Pt, b: Pt) -> i64 {
    let dy = (a[0] - b[0]) as i64;
    let dx = (a[1] - b[1]) as i64;
    dy * dy + dx * dx
}

fn extent(points: &[Sample]) -> (Pt, Pt) {
    let (mut lo, mut hi) = (points[0].at, points[0].at);
    for p in points {
        for d in 0..2 {
            lo[d] = lo[d].min(p.at[d]);
            hi[d] = hi[d].max(p.at[d])
        }
    }
    (lo, hi)
}

// Bound adversarial partitions with heap selection, choosing the right child on ties.
fn heap_select(points: &mut [Sample], d: usize, k: usize) {
    fn repair(a: &mut [Sample], d: usize, root: usize, value: Sample) {
        let mut i = root;
        while 2 * i + 1 < a.len() {
            let left = 2 * i + 1;
            let right = left + 1;
            let child = if right < a.len() && a[right].at[d] >= a[left].at[d] {
                right
            } else {
                left
            };
            a[i] = a[child];
            i = child;
        }
        while i > root && a[(i - 1) / 2].at[d] < value.at[d] {
            a[i] = a[(i - 1) / 2];
            i = (i - 1) / 2;
        }
        a[i] = value;
    }
    let (top, rest) = points.split_at_mut(k + 1);
    for root in (0..top.len() / 2).rev() {
        repair(top, d, root, top[root]);
    }
    for v in rest {
        if v.at[d] < top[0].at[d] {
            let item = std::mem::replace(v, top[0]);
            repair(top, d, 0, item);
        }
    }
    top.swap(0, k);
}

// Hoare partition and median-of-three with the tie order of the baseline GCC build.
fn median(points: &mut [Sample], d: usize) {
    let mut a = points;
    let mut k = a.len() / 2;
    let mut depth = 2 * a.len().ilog2();
    while a.len() > 3 {
        if depth == 0 {
            return heap_select(a, d, k);
        }
        depth -= 1;
        let n = a.len();
        let (i, j, l) = (1, n / 2, n - 1);
        let (x, y, z) = (a[i].at[d], a[j].at[d], a[l].at[d]);
        let pivot = if x < y {
            if y < z {
                j
            } else if x < z {
                l
            } else {
                i
            }
        } else if x < z {
            i
        } else if y < z {
            l
        } else {
            j
        };
        a.swap(0, pivot);
        let value = a[0].at[d];
        let (mut left, mut right) = (1, n);
        loop {
            while a[left].at[d] < value {
                left += 1
            }
            right -= 1;
            while a[right].at[d] > value {
                right -= 1
            }
            if left >= right {
                break;
            }
            a.swap(left, right);
            left += 1;
        }
        if k < left {
            a = &mut a[..left]
        } else {
            k -= left;
            a = &mut a[left..]
        }
    }
    a.sort_by_key(|p| p.at[d]);
}

fn partition(a: &mut [Sample], d: usize, bound: i32) -> usize {
    let (mut i, mut j) = (0, a.len());
    while i < j {
        if a[i].at[d] < bound {
            i += 1
        } else if a[j - 1].at[d] >= bound {
            j -= 1
        } else {
            a.swap(i, j - 1);
            j -= 1;
            i += 1
        }
    }
    i
}

enum Node {
    Leaf(std::ops::Range<usize>),
    Split(usize, f64, Box<[Node; 2]>),
}

fn build(points: &mut [Sample], start: usize) -> Node {
    let n = points.len();
    if n <= 16 {
        return Node::Leaf(start..start + n);
    }
    let (lo, hi) = extent(points);
    let d = usize::from(hi[0] - lo[0] < hi[1] - lo[1]);
    median(points, d);
    let border = points[n / 2].at[d];
    let (m, split) = if border == lo[d] {
        (partition(points, d, border + 1), (border as f64).next_up())
    } else {
        (partition(&mut points[..n / 2], d, border), border as f64)
    };
    let (a, b) = points.split_at_mut(m);
    Node::Split(d, split, Box::new([build(a, start), build(b, start + m)]))
}

// Strict comparisons and preference for the left child on ties matter here.
struct Queue<T>(Vec<(f64, T)>);
impl<T> Queue<T> {
    fn push(&mut self, priority: f64, item: T) {
        let a = &mut self.0;
        let mut i = a.len();
        a.push((priority, item));
        while i > 0 && a[(i - 1) / 2].0 > priority {
            a.swap(i, (i - 1) / 2);
            i = (i - 1) / 2;
        }
    }
    fn pop(&mut self) -> T {
        let a = &mut self.0;
        let value = a.swap_remove(0).1;
        let mut i = 0;
        while 2 * i + 1 < a.len() {
            let mut j = 2 * i + 1;
            if j + 1 < a.len() && a[j + 1].0 < a[j].0 {
                j += 1
            }
            if a[i].0 <= a[j].0 {
                break;
            }
            a.swap(i, j);
            i = j;
        }
        value
    }
}

struct Neighbors<'a> {
    points: &'a [Sample],
    root: Node,
    limits: (Pt, Pt),
}

impl<'a> Neighbors<'a> {
    fn new(points: &'a mut [Sample]) -> Self {
        let limits = extent(points);
        let root = build(points, 0);
        Self {
            root,
            points,
            limits,
        }
    }
    fn near(&self, p: Pt) -> impl Iterator<Item = Sample> {
        let mut frontier = Queue(Vec::new());
        let mut best = Queue(Vec::with_capacity(12));
        let mut bound = 3.01 * 3.01;
        let (lo, hi) = self.limits;
        let mut side = p;
        for d in 0..2 {
            side[d] = p[d].clamp(lo[d], hi[d])
        }
        let mut dist = measure(p, side) as f64;
        let mut sides = [0, 1].map(|d| f64::from(p[d] - side[d]).powi(2));
        let mut cur = &self.root;
        loop {
            match cur {
                Node::Leaf(range) => {
                    for &point in &self.points[range.clone()] {
                        let r = measure(point.at, p) as f64;
                        if r < bound {
                            if best.0.len() == 12 {
                                best.pop();
                            }
                            best.push(-r, point);
                            if best.0.len() == 12 {
                                bound = -best.0[0].0
                            }
                        }
                    }
                    if frontier.0.is_empty() {
                        break;
                    }
                    (cur, dist, sides) = frontier.pop();
                }
                Node::Split(d, split, children) => {
                    if dist > bound {
                        break;
                    }
                    let distance = f64::from(p[*d]) - split;
                    let index = usize::from(distance >= 0.0);
                    let mut other = sides;
                    other[*d] = distance * distance;
                    let next = dist + (other[*d] - sides[*d]);
                    cur = &children[index];
                    if next <= bound {
                        frontier.push(next, (&children[1 - index], next, other))
                    }
                }
            }
        }
        // Only membership matters after truncating to the twelve nearest points.
        best.0
            .into_iter()
            .filter_map(|(priority, sample)| (-priority <= 2.25 * 2.25).then_some(sample))
    }
}
