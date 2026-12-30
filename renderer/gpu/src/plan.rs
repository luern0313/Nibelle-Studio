use crate::brush::Brush;
use crate::geometry::{extent, max_scale, Result};
use crate::render_pacer::{immediate, RenderPacer};
use kurbo::{Affine, BezPath, PathEl, Point, Rect, Shape, Vec2};
use std::{collections::BTreeMap, sync::Arc};

pub const PAINT: u32 = 0;
pub const IMAGE: u32 = 1;
pub const BRUSH: u32 = 2;
pub const BLUR_X: u32 = 3;
pub const BLUR_Y: u32 = 4;
pub const LUMINANCE: u32 = 5;
pub const PROFILE: u32 = 7;
pub const EXPORT: u32 = 8;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Blend {
    Over,
    In,
    Copy,
    Erase,
    Add,
}
pub struct Layer {
    pub width: u32,
    pub height: u32,
    pub last: usize,
}
impl Layer {
    pub fn rect(&self) -> Rect {
        Rect::new(0., 0., self.width as f64, self.height as f64)
    }
}
#[derive(Clone, Copy)]
pub struct Geometry {
    pub offset: usize,
    pub bounds: Rect,
}
pub struct Draw {
    pub shader: Option<Arc<str>>,
    pub object_c: f32,
    pub mode: u32,
    pub bounds: Rect,
    pub shape: usize,
    pub paint: usize,
    pub transform: Affine,
    pub alpha: f64,
    pub blend: Blend,
    pub source: Option<usize>,
    pub second: Option<usize>,
    pub inputs: [Option<usize>; crate::program::MAX_INPUTS],
    pub src_rect: Rect,
    pub aux: [f32; 4],
    pub custom: [f32; 4],
    pub packet: Option<usize>,
}
impl Draw {
    pub fn new(mode: u32, bounds: Rect) -> Self {
        Self {
            shader: None,
            object_c: 0.,
            mode,
            bounds,
            shape: 0,
            paint: 0,
            transform: Affine::IDENTITY,
            alpha: 1.,
            blend: Blend::Over,
            source: None,
            second: None,
            inputs: [None; crate::program::MAX_INPUTS],
            src_rect: Rect::ZERO,
            aux: [0.; 4],
            custom: [0.; 4],
            packet: None,
        }
    }
}
pub struct Step {
    pub shader: Option<Arc<str>>,
    pub target: usize,
    pub source: Option<usize>,
    pub second: Option<usize>,
    pub inputs: [Option<usize>; crate::program::MAX_INPUTS],
    pub packet: Option<usize>,
    pub blend: Blend,
}
#[derive(Default)]
pub struct Packet {
    parameters: BTreeMap<(String, [u32; 6]), u32>,
    pub shader: Option<Arc<str>>,
    pub brushes: Vec<u32>,
    pub segments: Vec<u32>,
    pub tasks: Vec<u32>,
    pub refs: Vec<u32>,
    pub pixels: u32,
}
pub struct Plan {
    // Surfaces owned by the caller across frames, never returned to the transient pool.
    pub retained: BTreeMap<usize, crate::device::Image>,
    pub layers: Vec<Layer>,
    pub steps: Vec<Step>,
    pub words: Vec<f32>,
    pub commands: Vec<[f32; 32]>,
    pub packets: Vec<Packet>,
    parameters: BTreeMap<(String, [u32; 6]), usize>,
}
fn box4(rect: Rect) -> [f32; 4] {
    [
        rect.x0 as f32,
        rect.y0 as f32,
        rect.x1 as f32,
        rect.y1 as f32,
    ]
}

// Each half-plane bounds the set of 8×8 cells containing a pixel that could
// pass brush.wgsl's center tests. Intersect on a row before creating references.
struct CellPlane {
    origin: f64,
    dx: f64,
    dy: f64,
}
impl CellPlane {
    fn intersect_row(&self, row: u32, first: &mut i64, last: &mut i64) {
        let at = self.origin + self.dy * f64::from(row);
        if self.dx > 0. {
            *first = (*first).max((-at / self.dx).ceil() as i64);
        } else if self.dx < 0. {
            *last = (*last).min((-at / self.dx).floor() as i64);
        } else if at < 0. {
            *last = -1;
        }
    }
}
impl Plan {
    pub fn new(w: u32, h: u32) -> Self {
        Self {
            layers: vec![Layer {
                width: w,
                height: h,
                last: 0,
            }],
            retained: BTreeMap::new(),
            steps: vec![],
            words: vec![0.],
            commands: vec![],
            packets: vec![],
            parameters: Default::default(),
        }
    }
    pub fn surface(&mut self, w: u32, h: u32) -> usize {
        let id = self.layers.len();
        self.layers.push(Layer {
            width: w,
            height: h,
            last: 0,
        });
        id
    }
    pub fn push(&mut self, data: &[f32]) -> usize {
        let pos = self.words.len();
        self.words.extend_from_slice(data);
        pos
    }
    pub fn parameters(&mut self, b: &crate::program::Binding) -> usize {
        let key = b.parameter_key();
        if let Some(i) = self.parameters.get(&key) {
            return *i;
        }
        let i = self.words.len();
        self.words.extend(b.words());
        self.parameters.insert(key, i);
        i
    }
    pub fn rect(&mut self, r: Rect) -> Geometry {
        let pos = self.push(&[
            r.x0 as f32,
            r.y0 as f32,
            r.x1 as f32,
            r.y1 as f32,
            0.,
            0.,
            0.,
            0.,
        ]);
        Geometry {
            offset: pos,
            bounds: r,
        }
    }
    pub fn path(
        &mut self,
        path: &BezPath,
        m: Affine,
        evenodd: bool,
        window: Rect,
    ) -> Result<Geometry> {
        immediate(self.path_paced(path, m, evenodd, window, &mut RenderPacer::immediate()))
    }
    pub(crate) async fn path_paced(
        &mut self,
        path: &BezPath,
        m: Affine,
        evenodd: bool,
        window: Rect,
        pacer: &mut RenderPacer,
    ) -> Result<Geometry> {
        // Flatten in device coordinates. Keep intersections to the right of the tile for winding.
        const CHUNK: usize = 256;
        let local_bounds = if path.elements().len() < CHUNK {
            path.bounding_box()
        } else {
            let mut bbox: Option<Rect> = None;
            for (i, seg) in path.segments().enumerate() {
                if i % CHUNK == 0 {
                    pacer.checkpoint().await?;
                }
                let b = seg.bounding_box();
                bbox = Some(bbox.map_or(b, |prev| prev.union(b)));
            }
            bbox.unwrap_or_default()
        };
        let bounds = m.transform_rect_bbox(local_bounds);
        let visible = bounds.intersect(window);
        if visible.is_zero_area() {
            return Ok(Geometry {
                offset: 0,
                bounds: Rect::ZERO,
            });
        }
        let first = (visible.y0 / 8.).floor() as i32;
        let end = (visible.y1 / 8.).ceil() as i32;
        let mut bands = vec![Vec::<[f32; 5]>::new(); (end - first).max(1) as usize];
        let mut add = |a: Point, b: Point| {
            if a.y == b.y || a.x.max(b.x) < visible.x0 - 1. {
                return;
            }
            let (low, high, sign) = if a.y < b.y { (a, b, 1.) } else { (b, a, -1.) };
            let line = [
                low.y as f32,
                high.y as f32,
                low.x as f32,
                ((high.x - low.x) / (high.y - low.y)) as f32,
                sign,
            ];
            let start = ((low.y / 8.).floor() as i32).max(first);
            let stop = ((high.y / 8.).ceil() as i32).min(end);
            for i in start..stop {
                bands[(i - first) as usize].push(line)
            }
        };
        let mut start = None;
        let mut last = Point::ZERO;
        let mut edge = |el| match el {
            PathEl::MoveTo(p) => {
                if let Some(old) = start {
                    add(last, old)
                }
                last = m * p;
                start = Some(last);
            }
            PathEl::LineTo(p) => {
                let q = m * p;
                add(last, q);
                last = q;
            }
            PathEl::ClosePath => {
                if let Some(old) = start.take() {
                    add(last, old);
                    last = old;
                }
            }
            _ => unreachable!(),
        };
        let tolerance = 0.035 / max_scale(m).max(1e-8);
        let mut previous_end = None;
        for (i, chunk) in path.elements().chunks(CHUNK).enumerate() {
            if i != 0 {
                pacer.checkpoint().await?;
            }
            // kurbo flattens each curve from the previous element's endpoint. Seed
            // that input state without emitting a move or closing our actual contour.
            let seed = previous_end.map(PathEl::MoveTo);
            let mut skip_seed = seed.is_some();
            kurbo::flatten(
                seed.into_iter().chain(chunk.iter().copied()),
                tolerance,
                |el| {
                    if skip_seed {
                        skip_seed = false;
                    } else {
                        edge(el);
                    }
                },
            );
            previous_end = chunk.last().and_then(PathEl::end_point);
        }
        if let Some(old) = start {
            add(last, old)
        }
        let mut table = Vec::with_capacity(bands.len() * 2);
        for band in bands {
            table.extend([self.words.len() as f32, band.len() as f32]);
            for edges in band.chunks(4096) {
                if edges.len() == 4096 {
                    pacer.checkpoint().await?;
                }
                self.words.extend_from_slice(bytemuck::cast_slice(edges));
            }
        }
        let index = self.push(&table);
        let at = self.push(&[
            bounds.x0 as f32,
            bounds.y0 as f32,
            bounds.x1 as f32,
            bounds.y1 as f32,
            if evenodd { 2. } else { 1. },
            first as f32,
            (end - first) as f32,
            index as f32,
        ]);
        Ok(Geometry { offset: at, bounds })
    }
    pub fn draw(&mut self, target: usize, d: Draw, clips: &[Geometry]) {
        let mut rect = self.layers[target].rect().intersect(d.bounds);
        for clip in clips {
            rect = rect.intersect(clip.bounds)
        }
        if rect.is_zero_area() || d.alpha <= 0. && d.blend == Blend::Over {
            return;
        }
        let clip_offset = self.words.len();
        self.words.extend(clips.iter().map(|p| p.offset as f32));
        let [a, b, c, e, x, y] = d.transform.as_coeffs().map(|v| v as f32);
        let mut cmd = [0.; 32];
        let l = &self.layers[target];
        cmd[..4].copy_from_slice(&[
            l.width as f32,
            l.height as f32,
            d.mode as f32,
            d.alpha as f32,
        ]);
        cmd[4..8].copy_from_slice(&box4(rect.expand()));
        cmd[8..12].copy_from_slice(&[
            d.shape as f32,
            clip_offset as f32,
            clips.len() as f32,
            d.paint as f32,
        ]);
        cmd[12..16].copy_from_slice(&[a, b, c, e]);
        cmd[16..20].copy_from_slice(&[
            x,
            y,
            if d.blend == Blend::In { 1. } else { 0. },
            d.object_c,
        ]);
        cmd[20..24].copy_from_slice(&box4(d.src_rect));
        cmd[24..28].copy_from_slice(&d.aux);
        cmd[28..32].copy_from_slice(&d.custom);
        for id in [Some(target), d.source, d.second]
            .into_iter()
            .chain(d.inputs)
            .flatten()
        {
            self.layers[id].last = self.steps.len();
        }
        self.commands.push(cmd);
        self.steps.push(Step {
            shader: d.shader,
            target,
            source: d.source,
            second: d.second,
            inputs: d.inputs,
            packet: d.packet,
            blend: d.blend,
        });
    }
    pub fn stamp(
        &mut self,
        target: usize,
        source: usize,
        m: Affine,
        alpha: f64,
        blend: Blend,
        clips: &[Geometry],
    ) {
        let src = self.layers[source].rect();
        let [_, b, c, _, _, _] = m.as_coeffs();
        let shape = if b == 0. && c == 0. {
            let bounds = m.transform_rect_bbox(src);
            if bounds == bounds.round() {
                Geometry { offset: 0, bounds }
            } else {
                self.rect(bounds)
            }
        } else {
            self.path(&src.to_path(0.01), m, false, self.layers[target].rect())
                .expect("rectangle")
        };
        let mut d = Draw::new(IMAGE, shape.bounds);
        d.shape = shape.offset;
        d.source = Some(source);
        d.src_rect = src;
        d.transform = m.inverse();
        d.alpha = alpha;
        d.blend = blend;
        d.aux = [
            src.width() as f32,
            src.height() as f32,
            if m.as_coeffs()[..4] == [1., 0., 0., 1.]
                && m.as_coeffs()[4..].iter().all(|v| v.fract() == 0.)
            {
                0.
            } else {
                2.
            },
            0.,
        ];
        self.draw(target, d, clips)
    }
    pub fn gaussian(&mut self, source: usize, sigma: f64) -> usize {
        let r = self.layers[source].rect();
        let radius = (3.5 * sigma).ceil() as usize;
        let mut weights: Vec<_> = (0..=radius)
            .map(|i| (-0.5 * (i as f64 / sigma).powi(2)).exp())
            .collect();
        let sum = 2. * weights.iter().sum::<f64>() - weights[0];
        for w in &mut weights {
            *w /= sum
        }
        let offset = self.push(&weights.into_iter().map(|v| v as f32).collect::<Vec<_>>());
        let mut src = source;
        for mode in [BLUR_X, BLUR_Y] {
            let dst = self.surface(r.width() as u32, r.height() as u32);
            let mut d = Draw::new(mode, r);
            d.source = Some(src);
            d.blend = Blend::Copy;
            d.aux = [r.width() as f32, r.height() as f32, 0., 0.];
            d.custom = [offset as f32, radius as f32, 0., 0.];
            self.draw(dst, d, &[]);
            src = dst;
        }
        src
    }
    pub(crate) async fn brush(
        &mut self,
        target: usize,
        brush: &Brush,
        until: Option<f64>,
        texture: Option<&crate::program::Binding>,
        m: Affine,
        paint: usize,
        paint_inv: Affine,
        alpha: f64,
        clips: &[Geometry],
        pacer: &mut crate::render_pacer::RenderPacer,
    ) -> Result<()> {
        let inv = m.inverse();
        let [a, b, c, d, _, _] = inv.as_coeffs();
        let window = self.layers[target].rect();
        if !a.is_finite() {
            return Ok(());
        }
        let normal_pad =
            |x: f64, y: f64| 0.5 * ((x * a + y * b).abs() + (x * c + y * d).abs()) + 1e-8;
        let mut cells = BTreeMap::<(u32, u32), Vec<u32>>::new();
        let mut segments = Vec::new();
        let mut bounds = None;
        for (part, seg) in brush.segments.iter().enumerate() {
            if until.is_some_and(|s| seg.a.s >= s) {
                break;
            }
            if part % 64 == 0 {
                pacer.checkpoint().await?;
            }
            let start = seg.a.p;
            let end = seg.b.p;
            let delta = end - start;
            let len = delta.hypot();
            if seg.radius <= 0. || len < 1e-8 {
                continue;
            }
            let rect = m
                .transform_rect_bbox(extent(&[start, end]).inflate(seg.radius, seg.radius))
                .expand()
                .intersect(window);
            if rect.is_zero_area() {
                continue;
            }
            bounds = Some(bounds.map_or(rect, |r: Rect| r.union(rect)));
            let [l, t, r, bt] = box4(rect).map(|v| v as u32);
            let index = (segments.len() / 36) as u32;
            let direction = delta / len;
            let nx = -direction.y;
            let ny = direction.x;
            let p = inv * Point::new(l as f64, t as f64) - start;
            let [p0, p1] = seg.planes.map(|v| v.unwrap_or_default());
            let floats = [
                start.x,
                start.y,
                seg.a.left,
                seg.a.right,
                delta.x,
                delta.y,
                seg.b.left,
                seg.b.right,
                len,
                direction.x,
                direction.y,
                seg.radius,
                p0.x,
                p0.y,
                p1.x,
                p1.y,
                seg.a.s,
                seg.b.s - seg.a.s,
                seg.a.load,
                seg.b.load - seg.a.load,
            ];
            segments.extend(floats.map(|v| (v as f32).to_bits()));
            segments.extend([
                l,
                t,
                r,
                bt,
                seg.planes[0].is_some() as u32,
                seg.planes[1].is_some() as u32,
                seg.caps[0],
                seg.caps[1],
            ]);
            segments.extend(
                [
                    seg.radius + normal_pad(nx, ny),
                    -normal_pad(p0.x, p0.y),
                    normal_pad(p1.x, p1.y),
                    0.,
                    p.x,
                    p.y,
                    seg.a.pressure,
                    seg.b.pressure,
                ]
                .map(|v| (v as f32).to_bits()),
            );
            let (left, top) = (l / 8, t / 8);
            let cols = r.div_ceil(8) - left;
            let rows = bt.div_ceil(8) - top;
            if cols <= 2 && rows <= 2 {
                for y in top..top + rows {
                    for x in left..left + cols {
                        cells.entry((y, x)).or_default().push(index);
                    }
                }
                continue;
            }
            let u = Vec2::new(a, b);
            let v = Vec2::new(c, d);
            let first_center = p + u * (4. - f64::from(l % 8)) + v * (4. - f64::from(t % 8));
            // Cover the error of the WGSL f32 matrix products, additions and dot
            // products, including cancellation under shear and translated strokes.
            let sx = f64::from(r - l) + 8.;
            let sy = f64::from(bt - t) + 8.;
            let mag_x = p.x.abs() + delta.x.abs() + a.abs() * sx + c.abs() * sy;
            let mag_y = p.y.abs() + delta.y.abs() + b.abs() * sx + d.abs() * sy;
            let plane = |axis: Vec2, base: Vec2, margin: f64| {
                let x = axis.dot(u);
                let y = axis.dot(v);
                let roundoff = 32.
                    * f32::EPSILON as f64
                    * (1. + axis.x.abs() * mag_x + axis.y.abs() * mag_y + margin);
                CellPlane {
                    // Centers in this cell are at most 3.5 pixels from its center,
                    // plus the half-pixel footprint already allowed by the shader.
                    origin: axis.dot(first_center - base)
                        + margin
                        + 4. * (x.abs() + y.abs())
                        + roundoff,
                    dx: x * 8.,
                    dy: y * 8.,
                }
            };
            let normal = Vec2::new(nx, ny);
            // Missing endpoint planes produce an unrestricted half-plane.
            let planes = [
                plane(normal, Vec2::ZERO, seg.radius),
                plane(-normal, Vec2::ZERO, seg.radius),
                plane(p0, Vec2::ZERO, 0.),
                plane(-p1, delta, 0.),
            ];
            for row in 0..rows {
                if row != 0 && row % 32 == 0 {
                    pacer.checkpoint().await?;
                }
                let (mut first, mut last) = (0, i64::from(cols) - 1);
                for plane in &planes {
                    plane.intersect_row(row, &mut first, &mut last);
                }
                let y = top + row;
                for col in first..=last {
                    let x = left + col as u32;
                    cells.entry((y, x)).or_default().push(index)
                }
            }
        }
        let Some(bounds) = bounds else { return Ok(()) };
        if cells.is_empty() {
            return Ok(());
        }
        // A long diagonal or broken stroke can touch very little of its bounding box.
        // Group occupied 8x8 workgroups into 96x96 masks before reserving GPU storage.
        let mut tiles = BTreeMap::new();
        for (cell_index, ((y, x), refs)) in cells.into_iter().enumerate() {
            if cell_index % 512 == 0 {
                pacer.checkpoint().await?;
            }
            let cell = Rect::new(
                (x * 8) as f64,
                (y * 8) as f64,
                (x * 8 + 8) as f64,
                (y * 8 + 8) as f64,
            )
            .intersect(bounds);
            let (area, jobs) = tiles
                .entry((y / 12, x / 12))
                .or_insert_with(|| (cell, Vec::new()));
            *area = area.union(cell);
            jobs.push((x, y, refs));
        }
        let pixels = tiles
            .values()
            .try_fold(0u32, |total, (r, _)| total.checked_add(r.area() as u32))
            .ok_or("笔刷采样区过大")?;
        if self.packets.last().is_none_or(|p| {
            p.shader.as_deref() != texture.map(|b| b.shader.as_ref())
                || p.pixels.saturating_add(pixels) > 4_000_000
                || p.segments.len() + segments.len() > 4_000_000
                || p.refs.len() > 4_000_000
        }) {
            // Only the last packet can grow. Release its spare capacity before
            // building the next one so it doesn't accumulate across the plan.
            if let Some(previous) = self.packets.last_mut() {
                previous.segments.shrink_to_fit();
                previous.tasks.shrink_to_fit();
                previous.refs.shrink_to_fit();
            }
            self.packets.push(Packet {
                shader: texture.map(|b| b.shader.clone()),
                ..Default::default()
            })
        }
        let packet = self.packets.len() - 1;
        let buf = &mut self.packets[packet];
        let first = (buf.segments.len() / 36) as u32;
        buf.segments.extend(segments);
        let bid = (buf.brushes.len() / 12) as u32;
        buf.brushes
            .extend([a as f32, b as f32, c as f32, d as f32].map(f32::to_bits));
        buf.brushes.extend(brush.paper.map(f32::to_bits));
        let offset = texture.map_or(0, |binding| {
            *buf.parameters
                .entry(binding.parameter_key())
                .or_insert_with(|| {
                    let i = buf.refs.len() as u32;
                    buf.refs.extend(binding.words().map(f32::to_bits));
                    i
                })
        });
        buf.brushes.extend([
            brush.seed,
            offset,
            (until.unwrap_or(0.) as f32).to_bits(),
            0,
        ]);
        let mut stamps = Vec::with_capacity(tiles.len());
        for (area, cells) in tiles.into_values() {
            pacer.checkpoint().await?;
            let [l, t, r, bottom] = box4(area).map(|v| v as u32);
            let w = r - l;
            let offset = buf.pixels;
            buf.pixels += (bottom - t) * w;
            for (x, y, refs) in cells {
                buf.tasks.extend([
                    x * 8,
                    y * 8,
                    l,
                    t,
                    r,
                    bottom,
                    w,
                    offset,
                    buf.refs.len() as u32,
                    refs.len() as u32,
                    bid,
                    0,
                ]);
                buf.refs.extend(refs.into_iter().map(|i| first + i));
            }
            stamps.push((area, [l as f32, t as f32, w as f32, offset as f32]));
        }
        for (area, params) in stamps {
            let mut cmd = Draw::new(BRUSH, area);
            cmd.paint = paint;
            cmd.transform = paint_inv;
            cmd.alpha = alpha;
            cmd.packet = Some(packet);
            cmd.aux = params;
            self.draw(target, cmd, clips);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Scene, ViewState};
    use std::collections::HashSet;

    #[test]
    fn flattening_batches_leave_closed_and_open_winding_unchanged() {
        let mut shape = BezPath::new();
        // These extrema also make the reference flattened path's tight bounds
        // identical to the input curves' tight bounds.
        shape.move_to((0., 0.));
        shape.line_to((32., 0.));
        shape.line_to((32., 32.));
        shape.line_to((0., 32.));
        shape.close_path();
        for i in 0..1800 {
            if i % 253 == 0 {
                shape.move_to((1., 4.));
            }
            if i % 251 == 250 {
                shape.close_path();
                shape.move_to((3., 4.));
            }
            if i % 3 == 0 {
                shape.curve_to((7., 3.), (8., 5.), (6., 1.));
            } else {
                shape.quad_to((1., 2.), (3., 4.));
            }
        }
        let m = Affine::new([1.25, 0.1, -0.15, 0.8, 0.375, 0.125]);
        let mut lines = BezPath::new();
        kurbo::flatten(&shape, 0.035 / max_scale(m), |el| lines.push(el));
        for evenodd in [false, true] {
            let mut reference = Plan::new(64, 64);
            let mut actual = Plan::new(64, 64);
            let window = Rect::new(0., 0., 64., 64.);
            reference.path(&lines, m, evenodd, window).unwrap();
            actual.path(&shape, m, evenodd, window).unwrap();
            assert_eq!(actual.words, reference.words);
        }
    }

    #[test]
    fn wide_segments_keep_every_cell_that_passes_shader_center_tests() {
        let scene = Scene::parse(r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibelle:paint:2" data-nibelle-version="2" width="200" height="175"><path id="wide" nib:brush="sys-pen" stroke="red" stroke-width="70" fill="none" d="M12 23 Q62 115 101 48 L141 122"/></svg>"#).unwrap();
        for matrix in [
            Affine::IDENTITY,
            Affine::new([1.25, 0.42, -0.24, 0.8, 13.375, -5.875]),
            Affine::new([-0.83, 0.15, 0.65, 0.93, 149.8, 4.2]),
        ] {
            let plan = scene.plan(210, 180, matrix, &ViewState::default()).unwrap();
            assert_eq!(plan.packets.len(), 1);
            let packet = &plan.packets[0];
            let mut kept = HashSet::new();
            for task in packet.tasks.chunks_exact(12) {
                let first = task[8] as usize;
                for &seg in &packet.refs[first..first + task[9] as usize] {
                    kept.insert((seg as usize, task[0] / 8, task[1] / 8));
                }
            }
            let inv = packet.brushes[..4]
                .iter()
                .map(|&v| f32::from_bits(v))
                .collect::<Vec<_>>();
            let mut unculled = 0;
            for (id, seg) in packet.segments.chunks_exact(36).enumerate() {
                let f = |i: usize| f32::from_bits(seg[i]);
                let (left, top, right, bottom) = (seg[20], seg[21], seg[22], seg[23]);
                unculled +=
                    ((right.div_ceil(8) - left / 8) * (bottom.div_ceil(8) - top / 8)) as usize;
                for y in top..bottom {
                    for x in left..right {
                        if kept.contains(&(id, x / 8, y / 8)) {
                            continue;
                        }
                        let (dx, dy) = ((x - left) as f32, (y - top) as f32);
                        let cx = f(32) + inv[0] * dx + inv[2] * dy + (inv[0] + inv[2]) * 0.5;
                        let cy = f(33) + inv[1] * dx + inv[3] * dy + (inv[1] + inv[3]) * 0.5;
                        assert!(
                            (-cx * f(10) + cy * f(9)).abs() > f(28)
                                || seg[24] != 0 && cx * f(12) + cy * f(13) < f(29)
                                || seg[25] != 0
                                    && (cx - f(4)) * f(14) + (cy - f(5)) * f(15) > f(30),
                            "a live pixel was removed at ({x},{y}) for segment {id}"
                        );
                    }
                }
            }
            assert!(kept.len() * 2 < unculled);
        }
    }
}
