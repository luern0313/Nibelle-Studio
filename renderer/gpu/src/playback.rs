//! A playback cursor windows only the visible composition. Masks and shader
//! inputs always sample the original artwork. Timing belongs to Studio.
use crate::device::{image, Image};
use crate::geometry::{max_scale, number, opacity, Result};
use crate::paint::{rgba, Layers};
use crate::plan::{Blend, Plan};
use crate::{Scene, ViewState};
use kurbo::{Affine, BezPath, Ellipse, ParamCurve, ParamCurveArclen, Point, Rect, Shape};
use std::collections::HashMap;
use std::ops::Range;

pub(crate) enum Reveal {
    Filled,
    Fill(BezPath),
    Pen(f64),
    Stroke(BezPath),
    Adjust(f64),
}

#[derive(Clone, Copy)]
enum Motion {
    Fill(usize),
    Pen,
    Stroke(f64),
    Adjust,
}
struct Action {
    node: usize,
    motion: Motion,
    // kind, travel, span, width, bend, start and end in canvas coordinates.
    metrics: [f64; 9],
}

pub(crate) struct Playback {
    pub state: ViewState,
    pub layers: Layers,
    actions: Vec<Action>,
    ranges: Vec<Range<usize>>,
    cache: HashMap<Area, Snapshot>,
}

impl Playback {
    pub fn new(scene: &Scene, state: ViewState) -> Result<Self> {
        let mut playback = Self {
            layers: scene.resolve_layers(&state)?,
            state,
            actions: Vec::new(),
            ranges: vec![0..0; scene.nodes.len()],
            cache: HashMap::new(),
        };
        playback.visit(scene, 0)?;
        Ok(playback)
    }
    pub fn metrics(&self, scene: &Scene) -> Vec<f64> {
        let mut result = Vec::with_capacity(self.actions.len() * 13);
        let fit = scene.fit();
        let canvas = Rect::new(0., 0., scene.width, scene.height);
        for action in &self.actions {
            result.extend(action.metrics);
            let node = &scene.nodes[action.node];
            // Include bends, closed paths and stroke width, not just the two
            // points of pen travel. Adjustments affect the entire composition.
            let bounds = match action.motion {
                Motion::Adjust => canvas,
                _ => (fit * node.world)
                    .transform_rect_bbox(node.paint_bounds)
                    .intersect(canvas),
            };
            result.extend([bounds.x0, bounds.y0, bounds.x1, bounds.y1]);
        }
        result
    }
    fn visit(&mut self, scene: &Scene, i: usize) -> Result<()> {
        let start = self.actions.len();
        let n = &scene.nodes[i];
        let bindings = scene.shaders.nodes.get(&i).into_iter().flatten();
        let enabled = |slot: &str| {
            bindings
                .clone()
                .any(|b| b.slot.starts_with(slot) && !self.layers.bypass.contains(&b.address))
        };
        let skip = bindings.clone().any(|b| {
            b.source.as_ref().is_some_and(|key| {
                self.layers.explicit_hidden.contains(&scene.ids[key])
                    || self.layers.bypass.contains(&b.address)
            })
        });
        let m = scene.fit() * n.world;
        if self.layers.visible(i, n)
            && opacity(n.a("opacity", "1"))? > 0.
            && m.determinant() != 0.
            && !skip
        {
            if n.tag == "adjustmentLayer" {
                if enabled("effect:") {
                    self.actions.push(Action {
                        node: i,
                        motion: Motion::Adjust,
                        metrics: [2., 0., 0., 0., 0., 0., 0., 0., 0.],
                    });
                }
            } else if let Some(path) = &n.path {
                let paint = |kind: &str| {
                    let value = n.paint_value(kind);
                    value != "none"
                        && (!rgba(value).is_ok_and(|c| c[3] == 0.)
                            || enabled("effect:")
                            || kind == "fill" && enabled("material"))
                };
                let box_px = m.transform_rect_bbox(n.bounds);
                let span = box_px.width().max(box_px.height());
                let breadth = box_px.width().min(box_px.height());
                let scale = max_scale(m);
                let size = scene.width.hypot(scene.height);
                if n.tag == "paintLayer" && !enabled("material") {
                    self.ranges[i] = start..start;
                    return Ok(());
                }
                if n.tag != "line"
                    && !n.bounds.is_zero_area()
                    && paint("fill")
                    && opacity(n.s("fill-opacity", "1"))? > 0.
                {
                    let bands = if span < size * 0.018 {
                        0
                    } else {
                        (breadth / (size * 0.085)).ceil().clamp(1., 5.) as usize
                    };
                    let (_, a) = sweep(n.bounds, bands, 0.);
                    let (_, b) = sweep(n.bounds, bands, 1.);
                    let (a, b) = (m * a, m * b);
                    self.actions.push(Action {
                        node: i,
                        motion: Motion::Fill(bands),
                        metrics: [
                            1.,
                            span * (bands.max(1) as f64),
                            span,
                            breadth,
                            0.,
                            a.x,
                            a.y,
                            b.x,
                            b.y,
                        ],
                    });
                }
                if paint("stroke") && opacity(n.s("stroke-opacity", "1"))? > 0. {
                    let width = number(n.s("stroke-width", "1"))? * scale;
                    if width > 0. {
                        let (length, motion) = if let Some(pen) = &n.brush {
                            (pen.length, Motion::Pen)
                        } else {
                            let length = path.segments().map(|s| s.arclen(0.01)).sum();
                            (length, Motion::Stroke(length))
                        };
                        if length > 0. {
                            let a = m * path.segments().next().unwrap().start();
                            let b = m * path.segments().last().unwrap().end();
                            let travel = length * scale;
                            let bend = (1. - a.distance(b) / travel).clamp(0., 1.);
                            self.actions.push(Action {
                                node: i,
                                motion,
                                metrics: [0., travel, span, width, bend, a.x, a.y, b.x, b.y],
                            });
                        }
                    }
                }
            } else {
                for child in self.layers.children(i, n).to_vec() {
                    self.visit(scene, child)?;
                }
            }
        }
        self.ranges[i] = start..self.actions.len();
        Ok(())
    }
    pub fn keep_path(&mut self, index: usize) {
        self.cache
            .retain(|area, _| self.ranges[area.node].contains(&index));
    }
    pub fn clear(&mut self) {
        self.cache.clear();
    }
    pub fn frame<'a>(
        &'a mut self,
        scene: &Scene,
        device: &'a wgpu::Device,
        index: usize,
        t: f64,
    ) -> Result<(&'a ViewState, &'a Layers, Frame<'a>, Vec<f64>)> {
        if index > self.actions.len() || !(0.0..=1.).contains(&t) {
            return Err("演示进度无效".into());
        }
        let cursor = index + usize::from(t == 1. && index < self.actions.len());
        let mut tip = Vec::new();
        let active = if let Some(action) = self.actions.get(index).filter(|_| t > 0. && t < 1.) {
            let n = &scene.nodes[action.node];
            let (reveal, p) = match action.motion {
                Motion::Adjust => (Reveal::Adjust(t), None),
                Motion::Fill(bands) => {
                    let (mask, p) = sweep(n.bounds, bands, t);
                    (Reveal::Fill(mask), Some(p))
                }
                Motion::Pen => {
                    let brush = n.brush.as_ref().unwrap();
                    let s = brush.length * t;
                    let k = brush.segments.partition_point(|line| line.b.s < s);
                    let p = brush
                        .segments
                        .get(k)
                        .filter(|line| line.a.s <= s)
                        .map(|line| {
                            line.a
                                .p
                                .lerp(line.b.p, (s - line.a.s) / (line.b.s - line.a.s))
                        });
                    (Reveal::Pen(s), p)
                }
                Motion::Stroke(length) => {
                    let (path, p) = stroke_prefix(n.path.as_ref().unwrap(), length * t);
                    (Reveal::Stroke(path), Some(p))
                }
            };
            if let Some(p) = p {
                let p = scene.fit() * n.world * p;
                tip.extend([p.x, p.y]);
            }
            Some((action.node, reveal))
        } else {
            None
        };
        Ok((
            &self.state,
            &self.layers,
            Frame {
                device,
                cursor,
                active,
                ranges: &self.ranges,
                cache: &mut self.cache,
            },
            tip,
        ))
    }
}

// A partially drawn ordinary stroke still goes through the normal dash/outline
// expansion. Keep MoveTo and completed closed contours verbatim.
fn stroke_prefix(path: &BezPath, mut length: f64) -> (BezPath, Point) {
    let mut result = BezPath::new();
    for (i, el) in path.iter().enumerate() {
        if let Some(seg) = path.get_seg(i) {
            let size = seg.arclen(0.01);
            if length < size {
                let end = seg.inv_arclen(length, 0.01);
                let part = seg.subsegment(0.0..end);
                result.push(part.as_path_el());
                return (result, part.end());
            }
            length -= size;
        }
        result.push(el);
    }
    (result, path.segments().last().unwrap().end())
}

// Adjacent passes alternate direction. Combine the completed bands and the
// curved leading edge into one nonzero clip so overlap cannot darken the fill.
fn sweep(rect: Rect, bands: usize, t: f64) -> (BezPath, Point) {
    if bands == 0 {
        let c = rect.center();
        return (
            Ellipse::new(c, (rect.width() * t * 0.72, rect.height() * t * 0.72), 0.).to_path(0.05),
            c,
        );
    }
    let major = rect.width().max(rect.height());
    let row = (t * bands as f64).floor().min((bands - 1) as f64);
    let f = t * bands as f64 - row;
    let reverse = row as usize % 2 == 1;
    let local = |u: f64, v: f64| {
        let x = if reverse { 1. - u } else { u };
        let y = v / bands as f64;
        let (u, v) = if rect.width() >= rect.height() {
            (x, y)
        } else {
            (y, x)
        };
        Point::new(rect.x0 + u * rect.width(), rect.y0 + v * rect.height())
    };
    let bend = (rect.width().min(rect.height()) / major / bands as f64 * 0.22).min(0.12);
    let edge = if row == 0. { 0. } else { 0.01 };
    // Keep the overlap with the previous pass covered through the turn.
    let x = f * (1. + 2. * bend) - bend;
    let mut mask = BezPath::new();
    mask.move_to(local(-0.01, -0.01));
    mask.line_to(local(1.01, -0.01));
    mask.line_to(local(1.01, row + edge));
    mask.line_to(local(x, row + edge));
    mask.quad_to(local(x + 2. * bend, row + 0.5), local(x, row + 1.01));
    mask.line_to(local(-0.01, row + 1.01));
    mask.close_path();
    (mask, local((x + bend).min(1.), row + 0.5))
}

// The saved image is the group's target immediately BEFORE its unfinished
// child. It therefore has the group's native space, including soft-edge passes.
#[derive(PartialEq, Eq, Hash)]
struct Area {
    node: usize,
    matrix: [u64; 6],
    width: u32,
    height: u32,
}
impl Area {
    fn new(plan: &Plan, node: usize, target: usize, m: Affine) -> Self {
        let layer = &plan.layers[target];
        Self {
            node,
            matrix: m.as_coeffs().map(f64::to_bits),
            width: layer.width,
            height: layer.height,
        }
    }
}
struct Snapshot {
    count: usize,
    image: Image,
}

pub(crate) struct Frame<'a> {
    device: &'a wgpu::Device,
    cursor: usize,
    active: Option<(usize, Reveal)>,
    ranges: &'a [Range<usize>],
    cache: &'a mut HashMap<Area, Snapshot>,
}

impl Frame<'_> {
    pub fn visible(&self, i: usize) -> bool {
        let r = &self.ranges[i];
        r.start < self.cursor || self.active.is_some() && r.contains(&self.cursor)
    }
    pub fn reveal(&self, i: usize) -> Option<&Reveal> {
        // At the exact boundary between an object's fill and outline the
        // fill is complete, but the first stroke sample has yet to land.
        let range = &self.ranges[i];
        if self.active.is_none() && range.start < self.cursor && self.cursor < range.end {
            return Some(&Reveal::Filled);
        }
        self.active
            .as_ref()
            .filter(|(node, _)| *node == i)
            .map(|(_, r)| r)
    }
    pub fn completed(&self, children: &[usize]) -> usize {
        children.partition_point(|&i| self.ranges[i].end <= self.cursor)
    }
    pub fn restore(
        &self,
        plan: &mut Plan,
        id: usize,
        target: usize,
        m: Affine,
        count: usize,
    ) -> usize {
        let area = Area::new(plan, id, target, m);
        let Some(snapshot) = self.cache.get(&area).filter(|s| s.count <= count) else {
            return 0;
        };
        let src = plan.surface(area.width, area.height);
        plan.retained.insert(src, snapshot.image.clone());
        plan.stamp(target, src, Affine::IDENTITY, 1., Blend::Copy, &[]);
        snapshot.count
    }
    pub fn save(&mut self, plan: &mut Plan, id: usize, target: usize, m: Affine, count: usize) {
        const MAX_PIXELS: u64 = 16 * 1024 * 1024;
        let area = Area::new(plan, id, target, m);
        let (w, h) = (area.width, area.height);
        let saved = if let Some(previous) = self.cache.remove(&area) {
            previous.image
        } else {
            let used = self
                .cache
                .keys()
                .map(|key| u64::from(key.width) * u64::from(key.height))
                .sum::<u64>();
            if used + u64::from(w) * u64::from(h) > MAX_PIXELS {
                return;
            }
            image(self.device, w, h)
        };
        let dest = plan.surface(w, h);
        plan.retained.insert(dest, saved.clone());
        plan.stamp(dest, target, Affine::IDENTITY, 1., Blend::Copy, &[]);
        self.cache.insert(
            area,
            Snapshot {
                count,
                image: saved,
            },
        );
    }
}
