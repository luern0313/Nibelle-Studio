//! Native-pixel ink measurements for diagnose and compare --routes.
use super::{bitmap, rounded, text::stroke_id, Result};
use image::{GrayImage, RgbImage, Rgba, RgbaImage};
use serde::Deserialize;
use serde_json::{json, Value};

type Point = [f64; 2];

fn shift(point: Point, normal: Point, offset: f64) -> Point {
    [point[0] + offset * normal[0], point[1] + offset * normal[1]]
}

fn distance(a: Point, b: Point) -> f64 {
    // Keep the same sum of squares as the vectorized norm in the original measurements.
    let x = a[0] - b[0];
    let y = a[1] - b[1];
    (x * x + y * y).sqrt()
}

#[derive(Clone, Copy)]
struct Grid {
    width: usize,
    height: usize,
}
impl Grid {
    fn new((width, height): (u32, u32)) -> Self {
        Self {
            width: width as usize,
            height: height as usize,
        }
    }
    fn map<T>(self, f: impl Fn(usize, usize) -> T) -> Vec<T> {
        let mut out = Vec::with_capacity(self.width * self.height);
        for y in 0..self.height {
            out.extend((0..self.width).map(|x| f(x, y)));
        }
        out
    }
    fn corners(self, [x, y]: Point) -> [(usize, f64); 4] {
        let axis = |coord: f64, len: usize| {
            let q = coord.clamp(0., (len - 1) as f64);
            let i = q as usize;
            (i, (i + 1).min(len - 1), q.fract())
        };
        let (x0, x1, a) = axis(x, self.width);
        let (y0, y1, b) = axis(y, self.height);
        [
            (y0 * self.width + x0, (1. - a) * (1. - b)),
            (y0 * self.width + x1, a * (1. - b)),
            (y1 * self.width + x0, (1. - a) * b),
            (y1 * self.width + x1, a * b),
        ]
    }
    // SciPy order=1, nearest border. The input is in pixel-centre coordinates.
    fn sample(self, image: &[f32], point: Point) -> f32 {
        self.corners(point.map(|x| x - 0.5))
            .into_iter()
            .map(|(i, a)| image[i] as f64 * a)
            .sum::<f64>() as f32
    }
    // OpenCV INTER_LINEAR uses a 5-bit fraction table for each f32 coordinate.
    fn bank(self, image: &RgbImage, point: Point) -> [f32; 3] {
        let corners =
            self.corners(point.map(|x| (((x - 0.5) as f32 * 32.).round_ties_even() / 32.) as f64));
        std::array::from_fn(|c| {
            corners
                .iter()
                .map(|&(i, a)| image.as_raw()[3 * i + c] as f32 * a as f32)
                .sum()
        })
    }
    fn gaussian(self, mut pixels: Vec<f32>, kernel: &[f64]) -> Vec<f32> {
        // Axis order and the f32 intermediate both affect peak ties.
        for vertical in [true, false] {
            pixels = self.map(|x, y| {
                let at = |d| {
                    let index = if vertical {
                        mirror(y, d, self.height, true) * self.width + x
                    } else {
                        y * self.width + mirror(x, d, self.width, true)
                    };
                    pixels[index] as f64
                };
                symmetric(at, kernel) as f32
            });
        }
        pixels
    }
    fn ink(self, image: &RgbaImage, left: u32, top: u32) -> Vec<f32> {
        let gray = self.map(|x, y| {
            let pixel = *image.get_pixel(left + x as u32, top + y as u32);
            bitmap::gray(bitmap::white(pixel)) as f32
        });
        self.gaussian(gray, INK)
    }
    fn tensor(self, field: &[f32]) -> [Vec<f32>; 3] {
        let gradients = self.map(|x, y| {
            if self.width == 1 || self.height == 1 {
                return [0., 0.];
            }
            let (l, r) = (x.saturating_sub(1), (x + 1).min(self.width - 1));
            let (u, d) = (y.saturating_sub(1), (y + 1).min(self.height - 1));
            [
                (field[y * self.width + r] - field[y * self.width + l]) / (r - l) as f32,
                (field[d * self.width + x] - field[u * self.width + x]) / (d - u) as f32,
            ]
        });
        [(0, 0), (0, 1), (1, 1)]
            .map(|(a, b)| self.gaussian(gradients.iter().map(|g| g[a] * g[b]).collect(), TENSOR))
    }
    fn route_gray(self, image: &RgbImage) -> Vec<f32> {
        let gray: Vec<_> = image
            .pixels()
            .map(|pixel| {
                let [r, g, b] = pixel.0.map(u32::from);
                ((9798 * r + 19235 * g + 3735 * b + 16384) >> 15) as f32
            })
            .collect();
        // OpenCV 4.10 RGB2GRAY followed by GaussianBlur(sigma=.65, BORDER_REFLECT_101).
        // Reproduce the AVX2 reference's fused groups and scalar tail on every CPU.
        const K: [f32; 4] = [0.61346436, 0.18785872, 0.005394578, 1.4526722e-5];
        let madd = |x: usize, val: f32, i: usize, sum: f32| {
            if x < self.width / 8 * 8 {
                val.mul_add(K[i], sum)
            } else {
                sum + val * K[i]
            }
        };
        let rows = if self.width == 1 {
            gray
        } else {
            self.map(|x, y| {
                (-3isize..=3).fold(0., |sum, d| {
                    let value = gray[y * self.width + mirror(x, d, self.width, false)];
                    madd(x, value, d.unsigned_abs(), sum)
                })
            })
        };
        if self.height == 1 {
            return rows;
        }
        self.map(|x, y| {
            let at = |d| rows[mirror(y, d, self.height, false) * self.width + x];
            (1..=3).fold(at(0) * K[0], |sum, d| {
                madd(x, at(d) + at(-d), d as usize, sum)
            })
        })
    }
}

// SciPy reflect repeats the edge pixel. OpenCV's default reflection skips it.
fn mirror(i: usize, d: isize, len: usize, include_edge: bool) -> usize {
    let j = i as isize + d;
    if (j as usize) < len {
        return j as usize;
    }
    if len == 1 {
        return 0;
    }
    let period = 2 * (len - 1 + include_edge as usize);
    let x = j.rem_euclid(period as isize) as usize;
    x.min(period - include_edge as usize - x)
}

fn symmetric(f: impl Fn(isize) -> f64, k: &[f64]) -> f64 {
    (1..k.len()).rev().fold(f(0) * k[0], |sum, i| {
        sum + (f(-(i as isize)) + f(i as isize)) * k[i]
    })
}

// Nonnegative halves of the normalized scipy.ndimage kernels, truncate=4.
// Sigma is 0.55 for luminance, 2 for orientation and 4 for wobble.
const INK: &[f64] = &[
    0.7216674298394028,
    0.13819584521282713,
    0.0009704398674715091,
];
const TENSOR: &[f64] = &[
    0.199474647864745,
    0.17603575888479037,
    0.12098748976534904,
    0.06475993660472744,
    0.026995957967298846,
    0.00876430436278587,
    0.002215963172596555,
    0.0004363490205067883,
    6.691628957263553e-05,
];
const WOBBLE: &[f64] = &[
    0.09973909953098634,
    0.0966704500421759,
    0.08801944640267212,
    0.07528702219271172,
    0.06049482183767315,
    0.04566388723834511,
    0.03238054475483474,
    0.021570092999531495,
    0.01349821928479074,
    0.007935193758683687,
    0.0043822301957513726,
    0.0022734710758779177,
    0.001108001311417132,
    0.0005072799652534629,
    0.00021817839435959137,
    8.815203999549902e-05,
    3.345874043329486e-05,
];

// A plateau contributes its lower midpoint. When computing prominence, only
// a strictly higher peak can end the search for the base on either side.
fn main_peak(profile: &[f32]) -> Option<usize> {
    let mut strongest = None;
    let mut second = 0.0f32;
    let mut i = 1;
    while i + 1 < profile.len() {
        let height = profile[i];
        if height < 10. || height <= profile[i - 1] {
            i += 1;
            continue;
        }
        let start = i;
        while i + 1 < profile.len() && profile[i + 1] == height {
            i += 1
        }
        let end = i;
        i += 1;
        if i == profile.len() || profile[i] >= height {
            continue;
        }
        let deep = |v: &f32| height as f64 - *v as f64 >= 5.;
        if !profile[..start]
            .iter()
            .rev()
            .take_while(|&&x| x <= height)
            .any(deep)
            || !profile[i..].iter().take_while(|&&x| x <= height).any(deep)
        {
            continue;
        }
        if strongest.is_none_or(|j: usize| profile[j] < height) {
            if let Some(j) = strongest {
                second = profile[j]
            }
            strongest = Some((start + end) / 2);
        } else {
            second = second.max(height)
        }
    }
    strongest.filter(|&j| (second as f64) < profile[j] as f64 * 0.60)
}

struct Sample {
    fraction: f64,
    center: Point,
    normal: Point,
    active: bool,
}
struct Pick {
    index: usize,
    delta: f64,
    width: f64,
}
struct Fields {
    grid: Grid,
    original: Vec<f32>,
    current: Vec<f32>,
    tensor: [Vec<f32>; 3],
}

impl Fields {
    fn pick(&self, s: &Sample, radius: usize, index: usize) -> Option<Pick> {
        if !s.active {
            return None;
        }
        let at = |field: &[f32], d| self.grid.sample(field, shift(s.center, s.normal, d));
        // Compare with the weaker flank at +/-4 px. Five current-image
        // positions suffice for the visibility gate over [-1,1] px.
        let visible = (-2..=2).any(|i| {
            let d = i as f64 / 2.;
            at(&self.current, d - 4.).min(at(&self.current, d + 4.)) - at(&self.current, d) >= 9.
        });
        if !visible {
            return None;
        }
        // The largest supported radius is 32 px at half-pixel intervals.
        let steps = radius * 2 + 8;
        let mut profile = [0.; 145];
        let raw = &mut profile[..=2 * steps];
        for (i, value) in raw.iter_mut().enumerate() {
            *value = at(&self.original, (i as f64 - steps as f64) / 2.);
        }
        let mut contrasts = [0.; 129];
        let ridge = &mut contrasts[..=4 * radius];
        for (value, w) in ridge.iter_mut().zip(raw.windows(17)) {
            *value = w[0].min(w[16]) - w[8];
        }
        let peak = main_peak(ridge)?;
        let delta = peak as f64 / 2. - radius as f64;
        let pos = shift(s.center, s.normal, delta);
        for d in [-4., 4.] {
            let [x, y] = shift(pos, s.normal, d);
            if x < 0.5
                || y < 0.5
                || x > self.grid.width as f64 - 0.5
                || y > self.grid.height as f64 - 0.5
            {
                return None;
            }
        }
        let [nx, ny] = s.normal;
        let [a, b, c] = self
            .tensor
            .each_ref()
            .map(|f| self.grid.sample(f, pos) as f64);
        if a * nx * nx + 2. * b * nx * ny + c * ny * ny < 0.78 * (a + c + 1.) {
            return None;
        }
        // NumPy compares the array against an f32 threshold, then uses f64
        // for the interpolated crossings of the weaker bank's half-height.
        let k = peak + 8;
        let level = raw[k] as f64 + ridge[peak] as f64 / 2.;
        let lo = (0..k).rev().find(|&j| raw[j] >= level as f32)?;
        let hi = (k + 1..raw.len()).find(|&j| raw[j] >= level as f32)?;
        let frac =
            |i: usize, j: usize| (raw[i] as f64 - level) / ((raw[i] - raw[j]) as f64).max(1e-6);
        let left = lo as f64 + frac(lo, lo + 1);
        let right = hi as f64 - frac(hi, hi - 1);
        Some(Pick {
            index,
            delta,
            width: (right - left) * 0.5,
        })
    }
}

fn median(values: impl Iterator<Item = f64>) -> f64 {
    let mut values: Vec<_> = values.collect();
    values.sort_unstable_by(f64::total_cmp);
    let n = values.len();
    rounded((values[(n - 1) / 2] + values[n / 2]) / 2., 2)
}

fn sections(samples: &[Sample], picks: &[Pick]) -> Vec<Value> {
    let mut spans = Vec::new();
    let bounds = [0., 1. / 3., 2. / 3., 1.000001];
    for (i, part) in ["起段", "中段", "末段"].into_iter().enumerate() {
        let contains = |s: &Sample| (bounds[i]..bounds[i + 1]).contains(&s.fraction);
        let total = samples.iter().filter(|s| contains(s)).count();
        if total == 0 {
            continue;
        }
        let group: Vec<_> = picks
            .iter()
            .filter(|p| contains(&samples[p.index]))
            .collect();
        let good = group.len() >= 3 && group.len() as f64 >= 0.4 * total as f64;
        spans.push(json!({
            "part":part, "samples":total, "reliable":group.len(),
            "offset_px":good.then(||median(group.iter().map(|p|p.delta))),
            "width_px":good.then(||median(group.iter().map(|p|p.width)))
        }));
    }
    spans
}

fn drift(samples: &[Sample], picks: &[Pick]) -> Option<Value> {
    // Split on discarded points, crop re-entry or a reversal. Equal excursions
    // retain the first run, in stroke order.
    let run = picks
        .chunk_by(|a, b| {
            a.delta.abs() >= 1.5
                && b.delta.abs() >= 1.5
                && a.delta * b.delta > 0.
                && b.index == a.index + 1
                && distance(samples[a.index].center, samples[b.index].center) <= 4.
        })
        .rev()
        .filter(|r| r.len() >= 3)
        .max_by_key(|r| {
            r.iter()
                .map(|p| (p.delta.abs() * 2.) as usize)
                .sum::<usize>()
        })?;
    let correction =
        |axis: usize| median(run.iter().map(|p| samples[p.index].normal[axis] * p.delta));
    Some(json!({
        "from":rounded(samples[run[0].index].fraction,3),
        "to":rounded(samples[run[run.len()-1].index].fraction,3),
        "dx_px":correction(0), "dy_px":correction(1)
    }))
}

fn draw_stroke(
    overlay: &mut RgbaImage,
    id: &str,
    samples: &[Sample],
    picks: &[Pick],
) -> Result<()> {
    let mut point = |[x, y]: Point, color| {
        overlay.put_pixel(x as u32, y as u32, Rgba(color));
    };
    for s in samples {
        point(s.center, [0, 154, 202, 255])
    }
    for p in picks {
        let s = &samples[p.index];
        point(shift(s.center, s.normal, p.delta), [230, 37, 106, 255]);
    }
    let [x, y] = samples[samples.len() / 2].center;
    stroke_id(overlay, x + 3., y + 2., id)
}

pub(super) fn diagnose(
    reference: &RgbaImage,
    rendered: &RgbaImage,
    meta: &Value,
    radius: usize,
    mut overlay: Option<&mut RgbaImage>,
) -> Result<Value> {
    if !(2..=32).contains(&radius) {
        return Err("--radius 应为 2–32 px".into());
    }
    let [left, top, right, bottom] =
        <[u32; 4]>::deserialize(&meta["box"]).map_err(|e| e.to_string())?;
    if right > reference.width()
        || bottom > reference.height()
        || left.checked_add(rendered.width()) != Some(right)
        || top.checked_add(rendered.height()) != Some(bottom)
    {
        return Err("画稿和参考图的原生尺寸不同".into());
    }
    let grid = Grid::new(rendered.dimensions());
    let original = grid.ink(reference, left, top);
    let fields = Fields {
        grid,
        tensor: grid.tensor(&original),
        original,
        current: grid.ink(rendered, 0, 0),
    };
    let mut report = Vec::new();
    for route in meta["routes"].as_array().ok_or("没有待诊断的笔路")? {
        let id = route["id"].as_str().ok_or("缺少笔路 ID")?;
        let points = route["points"].as_array().ok_or("缺少笔路采样点")?;
        if points.is_empty() {
            return Err(format!("{id} 在选区内没有笔路"));
        }
        let mut samples = Vec::with_capacity(points.len());
        for point in points {
            let (fraction, x, y, nx, ny, active) =
                <(f64, f64, f64, f64, f64, bool)>::deserialize(point).map_err(|e| e.to_string())?;
            samples.push(Sample {
                fraction,
                center: [x - left as f64, y - top as f64],
                normal: [nx, ny],
                active,
            });
        }
        let picks: Vec<_> = samples
            .iter()
            .enumerate()
            .filter_map(|(i, s)| fields.pick(s, radius, i))
            .collect();
        if let Some(plate) = overlay.as_deref_mut() {
            draw_stroke(plate, id, &samples, &picks)?;
        }
        report.push(json!({
            "id":id, "sections":sections(&samples,&picks), "drift":drift(&samples,&picks)
        }));
    }
    Ok(Value::Array(report))
}

// Match the scalar conversions performed before the original shape and bounds checks.
fn coordinate(value: &Value) -> Result<f64> {
    match value {
        Value::String(s) => {
            let raw = s.trim();
            let parsed = if raw.contains('_')
                && raw.split('_').all(|part| !part.is_empty())
                && raw
                    .as_bytes()
                    .windows(3)
                    .all(|w| w[1] != b'_' || (w[0].is_ascii_digit() && w[2].is_ascii_digit()))
            {
                raw.replace('_', "").parse()
            } else {
                raw.parse()
            };
            parsed.map_err(|_| format!("could not convert string to float: '{s}'"))
        }
        Value::Bool(b) => Ok(u8::from(*b) as f64),
        Value::Object(_) => {
            Err("float() argument must be a string or a real number, not 'dict'".into())
        }
        _ => Ok(value.as_f64().unwrap_or(f64::NAN)),
    }
}

fn route_points(name: &str, data: &Value, grid: Grid) -> Result<(Vec<Point>, Vec<f64>)> {
    let invalid = || format!("笔路 {name} 至少需要两个有效的 [x,y] 坐标");
    let rows = data
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_else(|| std::slice::from_ref(data));
    let columns = |row: &Value| row.as_array().map(Vec::len);
    let width = rows.first().and_then(columns);
    if rows.iter().any(|row| columns(row) != width) {
        return Err(format!("setting an array element with a sequence. The requested array has an inhomogeneous shape after 1 dimensions. The detected shape was ({},) + inhomogeneous part.",rows.len()));
    }
    if width != Some(2) || rows.len() < 2 {
        for row in rows {
            let values = row
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_else(|| std::slice::from_ref(row));
            for value in values {
                coordinate(value)?;
            }
        }
        return Err(invalid());
    }
    let mut points = Vec::with_capacity(rows.len());
    for row in rows {
        points.push([coordinate(&row[0])?, coordinate(&row[1])?]);
    }
    if !points.iter().flatten().all(|x| x.is_finite()) {
        return Err(invalid());
    }
    if points
        .iter()
        .any(|&[x, y]| x < 0. || y < 0. || x >= grid.width as f64 || y >= grid.height as f64)
    {
        return Err(format!("笔路 {name} 的坐标超出原图"));
    }
    let mut arc = Vec::with_capacity(points.len());
    arc.push(0.);
    for (i, pair) in points.windows(2).enumerate() {
        let next = arc[i] + distance(pair[0], pair[1]);
        if next <= arc[i] {
            return Err(format!("笔路 {name} 含有相邻重复点"));
        }
        arc.push(next);
    }
    Ok((points, arc))
}

// Solve the tridiagonal system for both first derivatives at once. As in
// SciPy's banded solve, partial pivoting may produce a second upper diagonal.
fn natural_slopes(points: &[Point], h: &[f64]) -> Vec<Point> {
    let count = points.len();
    let mut diag = vec![0.; count];
    let mut upper = vec![0.; count];
    let mut second = vec![0.; count];
    let mut slopes = vec![[0.; 2]; count];
    let slope = |i: usize, c: usize| (points[i + 1][c] - points[i][c]) / h[i];
    for i in 0..count {
        let j = i.saturating_sub(1);
        let k = i.min(count - 2);
        let end = i == 0 || i == count - 1;
        let lower = h[k];
        diag[i] = if end { 2. * h[k] } else { 2. * (h[j] + h[k]) };
        upper[i] = h[j];
        for c in 0..2 {
            slopes[i][c] = 3.
                * if end {
                    points[k + 1][c] - points[k][c]
                } else {
                    h[k] * slope(j, c) + h[j] * slope(k, c)
                };
        }
        if i > 0 && diag[i - 1].abs() < lower.abs() {
            let factor = diag[i - 1] / lower;
            diag[i - 1] = lower;
            let next = diag[i];
            diag[i] = upper[i - 1] - factor * next;
            upper[i - 1] = next;
            if i + 1 < count {
                second[i - 1] = upper[i];
                upper[i] = -factor * upper[i];
            }
            slopes.swap(i - 1, i);
            for c in 0..2 {
                slopes[i][c] -= factor * slopes[i - 1][c];
            }
        } else if i > 0 {
            let factor = lower / diag[i - 1];
            diag[i] -= factor * upper[i - 1];
            for c in 0..2 {
                slopes[i][c] -= factor * slopes[i - 1][c];
            }
        }
    }
    for i in (0..count).rev() {
        for c in 0..2 {
            if i + 1 < count {
                slopes[i][c] -= upper[i] * slopes[i + 1][c];
            }
            if i + 2 < count {
                slopes[i][c] -= second[i] * slopes[i + 2][c];
            }
            slopes[i][c] /= diag[i];
        }
    }
    slopes
}

// Arc positions are emitted lazily, at one-pixel intervals excluding the last anchor.
fn curve<'a>(
    points: &'a [Point],
    arc: &'a [f64],
) -> impl Iterator<Item = (Point, Point, bool)> + 'a {
    let h: Vec<_> = arc.windows(2).map(|w| w[1] - w[0]).collect();
    let slopes = natural_slopes(points, &h);
    let mut i = 0;
    (0..arc[points.len() - 1].ceil() as usize).map(move |step| {
        let t = step as f64;
        while t >= arc[i + 1] {
            i += 1
        }
        let x = t - arc[i];
        let mut pos = [0.; 2];
        let mut tangent = [0.; 2];
        for c in 0..2 {
            let slope = (points[i + 1][c] - points[i][c]) / h[i];
            let speed = slopes[i][c];
            let q = (speed + slopes[i + 1][c] - 2. * slope) / h[i];
            let a = q / h[i];
            let b = (slope - speed) / h[i] - q;
            // Evaluate in increasing powers, including the derivative factor last.
            pos[c] = points[i][c] + speed * x + b * (x * x) + a * (x * x * x);
            tangent[c] = speed + 2. * b * x + a * (x * x) * 3.;
        }
        let speed = distance(tangent, [0., 0.]);
        let length = speed.max(1e-12);
        (
            pos,
            [-tangent[1] / length, tangent[0] / length],
            speed > 1e-12,
        )
    })
}

fn locate(grid: Grid, field: &[f32], point: Point, normal: Point, center: f64) -> (f64, bool) {
    let mut best = f64::NEG_INFINITY;
    let mut choice = (0., false);
    for i in -32..=32 {
        let offset = i as f64 * 0.25;
        let distance = (offset - center).abs();
        if distance > 4. {
            continue;
        }
        let q = shift(point, normal, offset);
        let at = |s| grid.sample(field, shift(q, normal, s));
        let contrast = at(-3.5).min(at(3.5)) - at(0.);
        let response = contrast as f64 - 2.5 * distance;
        if response > best {
            best = response;
            choice = (offset, contrast >= 14.);
        }
    }
    choice
}

fn p95(v: &mut [f64]) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_unstable_by(f64::total_cmp);
    let z = (v.len() - 1) as f64 * 0.95;
    let (a, b, t) = (v[z.floor() as usize], v[z.ceil() as usize], z.fract());
    let value = if t >= 0.5 {
        b - (b - a) * (1. - t)
    } else {
        a + (b - a) * t
    };
    Some(rounded(value, 2))
}

// NumPy's float32 mean uses an eight-way pairwise sum, with a 128-item leaf.
fn pairwise_sum(v: &[f32]) -> f32 {
    if v.len() < 8 {
        return v.iter().sum();
    }
    if v.len() > 128 {
        let split = v.len() / 16 * 8;
        return pairwise_sum(&v[..split]) + pairwise_sum(&v[split..]);
    }
    let mut lanes = [0.; 8];
    let mut chunks = v.chunks_exact(8);
    for chunk in &mut chunks {
        for i in 0..8 {
            lanes[i] += chunk[i]
        }
    }
    let [a, b, c, d, e, f, g, h] = lanes;
    chunks
        .remainder()
        .iter()
        .fold(((a + b) + (c + d)) + ((e + f) + (g + h)), |s, &x| s + x)
}
fn add_wobble(run: &mut Vec<f64>, residuals: &mut Vec<f64>) {
    if run.len() >= 12 {
        for i in 2..run.len() - 2 {
            let mean = symmetric(
                |d| run[i.saturating_add_signed(d).min(run.len() - 1)],
                WOBBLE,
            );
            residuals.push((run[i] - mean).abs());
        }
    }
    run.clear();
}
fn mae(a: [f32; 3], b: [f32; 3]) -> f32 {
    ((a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs()) / 3.
}

struct Comparison<'a> {
    grid: Grid,
    images: [&'a RgbImage; 2],
    gray: [Vec<f32>; 2],
    domain: &'a GrayImage,
}
impl Comparison<'_> {
    fn measure(&self, anchors: &[Point], arc: &[f64]) -> Value {
        let allowed = |[x, y]: Point| {
            x >= 0.
                && x < self.grid.width as f64
                && y >= 0.
                && y < self.grid.height as f64
                && self.domain.get_pixel(x as u32, y as u32)[0] != 0
        };
        let mut samples = 0usize;
        let (mut gap, mut longest) = (0usize, 0);
        let (mut distinct, mut wrong) = (0usize, 0usize);
        let mut offsets = Vec::new();
        let mut run = Vec::new();
        let mut residuals = Vec::new();
        let mut errors = Vec::new();
        for (point, normal, moving) in curve(anchors, arc) {
            let (a, found) = locate(self.grid, &self.gray[0], point, normal, 0.);
            let q = shift(point, normal, a);
            if !found || !moving || !allowed(q) {
                add_wobble(&mut run, &mut residuals);
                gap = 0;
                continue;
            }
            samples += 1;
            let (b, visible) = locate(self.grid, &self.gray[1], point, normal, a);
            if visible {
                run.push(b - a);
                offsets.push((b - a).abs());
                gap = 0;
            } else {
                add_wobble(&mut run, &mut residuals);
                gap += 1;
                longest = longest.max(gap);
            }
            // Keep the reference banks fixed, even through gaps or a displaced candidate.
            let banks = [shift(q, normal, -3.5), shift(q, normal, 3.5)];
            if !banks.into_iter().all(allowed) {
                continue;
            }
            let [old, new] = self
                .images
                .map(|image| banks.map(|p| self.grid.bank(image, p)));
            let separated = mae(old[0], old[1]) > 24.;
            for i in 0..2 {
                let error = mae(old[i], new[i]);
                errors.push(error);
                if separated {
                    distinct += 1;
                    if mae(old[1 - i], new[i]) + 5. < error {
                        wrong += 1
                    }
                }
            }
        }
        add_wobble(&mut run, &mut residuals);
        let mean = (!errors.is_empty()).then(|| {
            // NumPy reduces contiguous float arrays in buffers of 8192 values.
            let sum: f32 = errors.chunks(8192).map(pairwise_sum).sum();
            rounded((sum as f64 / errors.len() as f64) as f32 as f64, 2)
        });
        json!({
            "reference_samples":samples,
            "coverage":(samples>0).then(||rounded(offsets.len() as f64/samples as f64,3)),
            "longest_gap_px":longest,
            "offset_p95_px":p95(&mut offsets),
            "local_wobble_p95_px":p95(&mut residuals),
            "bank_rgb_mae":mean,
            "distinct_bank_samples":distinct,
            "wrong_bank_samples":wrong
        })
    }
}

pub(super) fn measure_routes(
    reference: &RgbImage,
    candidate: &RgbImage,
    routes: &Value,
    domain: &GrayImage,
) -> Result<Value> {
    let routes = routes
        .as_object()
        .ok_or("笔路 JSON 需要用名称对应一组 [x,y] 坐标")?;
    let mut report = serde_json::Map::new();
    if routes.is_empty() {
        return Ok(Value::Object(report));
    }
    let grid = Grid::new(reference.dimensions());
    let images = [reference, candidate];
    let comparison = Comparison {
        grid,
        images,
        gray: images.map(|im| grid.route_gray(im)),
        domain,
    };
    for (name, data) in routes {
        let (anchors, arc) = route_points(name, data, grid)?;
        report.insert(name.clone(), comparison.measure(&anchors, &arc));
    }
    Ok(Value::Object(report))
}
