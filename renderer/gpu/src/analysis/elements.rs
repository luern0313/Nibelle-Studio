//! Counts refer to authored paths in the original layer hierarchy, including hidden artwork.
use super::rounded;
use roxmltree::{Document, Node};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::f64::consts::{FRAC_PI_2, TAU};
use svgtypes::{PathParser, PathSegment};

type Point = [f64; 2];
type Counts = BTreeMap<&'static str, usize>;

#[derive(Clone, Copy)]
struct Endpoint {
    position: Point,
    outward: Point,
}

impl Endpoint {
    fn from_points(mut points: impl Iterator<Item = Point>) -> Option<Self> {
        let [x, y] = points.next()?;
        for [px, py] in points {
            let length = (x - px).hypot(y - py);
            if length > 0.1 {
                return Some(Self {
                    position: [x, y],
                    outward: [(x - px) / length, (y - py) / length],
                });
            }
        }
        None
    }

    fn continuation(self, other: Self) -> Option<f64> {
        let [dx, dy] = [
            other.position[0] - self.position[0],
            other.position[1] - self.position[1],
        ];
        let [ux, uy] = self.outward;
        let [vx, vy] = other.outward;
        let gap = dx.hypot(dy);
        (gap <= 2.25
            && -(ux * vx + uy * vy) >= 20_f64.to_radians().cos()
            && (dx * uy - dy * ux).abs() < 1.)
            .then(|| rounded(gap, 2))
    }
}

#[derive(Default)]
struct Path {
    moves: usize,
    segments: usize,
    closed: bool,
    points: Vec<Point>,
}

impl Path {
    fn ends(&self) -> Option<[Endpoint; 2]> {
        if self.closed || self.moves != 1 {
            return None;
        }
        Some([
            Endpoint::from_points(self.points.iter().copied())?,
            Endpoint::from_points(self.points.iter().rev().copied())?,
        ])
    }

    fn parse(d: &str) -> Result<Self, String> {
        use PathSegment::*;
        let mut path = Self::default();
        let mut position = [0., 0.];
        let mut start = position;
        let mut cubic = None;
        let mut quad = None;
        for command in PathParser::from(d) {
            let [px, py] = position;
            let resolve = |abs: bool, x: f64, y: f64| if abs { [x, y] } else { [px + x, py + y] };
            let reflect = |p: Option<Point>| {
                let [x, y] = p.unwrap_or(position);
                [2. * px - x, 2. * py - y]
            };
            let prev_cubic = cubic.take();
            let prev_quad = quad.take();
            position = match command.map_err(|e| format!("路径数据无效：{e}"))? {
                MoveTo { abs, x, y } => {
                    start = resolve(abs, x, y);
                    position = start;
                    path.moves += 1;
                    path.points.push(start);
                    continue;
                }
                ClosePath { .. } => {
                    // A close verb only contributes a segment if it draws a line.
                    path.closed = true;
                    path.segments += usize::from(position != start);
                    position = start;
                    continue;
                }
                LineTo { abs, x, y } => resolve(abs, x, y),
                HorizontalLineTo { abs, x } => [if abs { x } else { px + x }, py],
                VerticalLineTo { abs, y } => [px, if abs { y } else { py + y }],
                CurveTo {
                    abs,
                    x1,
                    y1,
                    x2,
                    y2,
                    x,
                    y,
                } => {
                    path.points.push(resolve(abs, x1, y1));
                    cubic = Some(resolve(abs, x2, y2));
                    resolve(abs, x, y)
                }
                SmoothCurveTo { abs, x2, y2, x, y } => {
                    path.points.push(reflect(prev_cubic));
                    cubic = Some(resolve(abs, x2, y2));
                    resolve(abs, x, y)
                }
                Quadratic { abs, x1, y1, x, y } => {
                    quad = Some(resolve(abs, x1, y1));
                    resolve(abs, x, y)
                }
                SmoothQuadratic { abs, x, y } => {
                    quad = Some(reflect(prev_quad));
                    resolve(abs, x, y)
                }
                EllipticalArc {
                    abs,
                    rx,
                    ry,
                    x_axis_rotation,
                    large_arc,
                    sweep,
                    x,
                    y,
                } => {
                    let end = resolve(abs, x, y);
                    path.arc(
                        position,
                        end,
                        [rx.abs(), ry.abs()],
                        x_axis_rotation,
                        large_arc,
                        sweep,
                    );
                    position = end;
                    continue;
                }
            };
            if let Some(control) = cubic.or(quad) {
                path.points.push(control)
            }
            path.points.push(position);
            path.segments += 1;
        }
        Ok(path)
    }

    // SVG endpoint-to-center conversion in unit circle coordinates. A RecordingPen
    // observes cubic controls, including the endpoint rounding of the last cubic.
    fn arc(
        &mut self,
        from: Point,
        to: Point,
        [mut rx, mut ry]: Point,
        rotation: f64,
        large: bool,
        sweep: bool,
    ) {
        if rx == 0. || ry == 0. || from == to {
            return;
        }
        let snap = |n: f64| {
            if n.abs() < 1e-15 {
                0.
            } else if n.abs() > 1. - 1e-15 {
                n.signum()
            } else {
                n
            }
        };
        let (sin, cos) = rotation.to_radians().sin_cos();
        let (s, c) = (snap(sin), snap(cos));
        let [u, v] = [(from[0] - to[0]) * 0.5, (from[1] - to[1]) * 0.5];
        let [x, y] = [c * u + s * v, -s * u + c * v];
        let scale = (x * x / (rx * rx) + y * y / (ry * ry)).sqrt();
        if scale > 1. {
            rx *= scale;
            ry *= scale
        }
        let unit = |[x, y]: Point| {
            [
                (c * (1. / rx)) * x + (s * (1. / rx)) * y,
                (-s * (1. / ry)) * x + (c * (1. / ry)) * y,
            ]
        };
        let world = |[x, y]: Point| [(rx * c) * x - (ry * s) * y, (rx * s) * x + (ry * c) * y];
        let [ax, ay] = unit(from);
        let [bx, by] = unit(to);
        let (dx, dy) = (bx - ax, by - ay);
        let distance = dx * dx + dy * dy;
        if distance == 0. {
            return;
        }
        let side = if sweep == large { -1. } else { 1. };
        let offset = side * (1. / distance - 0.25).max(0.).sqrt();
        let cx = (ax + bx) * 0.5 - dy * offset;
        let cy = (ay + by) * 0.5 + dx * offset;
        let start = (ay - cy).atan2(ax - cx);
        let mut span = (by - cy).atan2(bx - cx) - start;
        if sweep && span < 0. {
            span += TAU
        } else if !sweep && span > 0. {
            span -= TAU
        }
        // Match fontTools' small allowance when splitting near a quarter turn.
        let n = (span.abs() / (FRAC_PI_2 + 0.001)).ceil() as usize;
        self.segments += n;
        let theta = |i: usize| start + i as f64 * span / n as f64;
        for i in 0..n {
            let (a, b) = (theta(i), theta(i + 1));
            let k = (4. / 3.) * ((b - a) * 0.25).tan();
            let (sa, ca) = a.sin_cos();
            let (sb, cb) = b.sin_cos();
            self.points.extend([
                world([ca - k * sa + cx, sa + k * ca + cy]),
                world([cb + cx + k * sb, sb + cy - k * cb]),
                world([cb + cx, sb + cy]),
            ]);
        }
    }
}

#[derive(Clone, Copy)]
struct Paint<'a> {
    role: &'a str,
    fill: bool,
    stroke: bool,
}

impl<'a> Paint<'a> {
    fn inherit(mut self, node: Node<'a, '_>) -> Self {
        self.role = node.attribute("data-paint-role").unwrap_or(self.role);
        if let Some(fill) = node.attribute("fill") {
            self.fill = fill != "none"
        }
        if let Some(stroke) = node.attribute("stroke") {
            self.stroke = stroke != "none"
        }
        if let Some(css) = node.attribute("style") {
            for entry in css.replace(' ', "").split(';') {
                match entry.split_once(':') {
                    Some(("fill", value)) => self.fill = value != "none",
                    Some(("stroke", value)) => self.stroke = value != "none",
                    _ => {}
                }
            }
        }
        self
    }

    fn counts(&self, path: Option<&Path>) -> Counts {
        let mut row = Counts::from([("elements", 1)]);
        if self.stroke {
            row.insert("strokes", 1);
        }
        if self.fill {
            let key = match self.role {
                "ink" => "ink_shapes",
                "light" => "lights",
                _ => "colors",
            };
            row.insert(key, 1);
        }
        if let Some(path) = path {
            if path.moves > 0 {
                row.insert("subpaths", path.moves);
            }
            if path.segments > 0 {
                row.insert("segments", path.segments);
            }
            row.insert(
                if self.stroke {
                    "stroke_segments"
                } else {
                    "fill_segments"
                },
                path.segments,
            );
            if self.stroke && path.moves > 1 {
                row.insert("multi_move_strokes", 1);
            }
        }
        row
    }
}

struct Pen<'a> {
    id: &'a str,
    ends: [Endpoint; 2],
}

struct PenGroup<'a> {
    layer: &'a str,
    pens: Vec<Pen<'a>>,
}

#[derive(Default)]
struct Statistics<'a> {
    total: Counts,
    layers: BTreeMap<&'a str, Counts>,
    including_children: BTreeMap<&'a str, Counts>,
    ancestors: Vec<&'a str>,
    transforms: Vec<&'a str>,
    // Preserve first appearance of each layer and exact translation chain.
    group_index: HashMap<(&'a str, Vec<&'a str>), usize>,
    groups: Vec<PenGroup<'a>>,
}

fn translation(transform: &str) -> bool {
    transform
        .trim()
        .strip_prefix("translate(")
        .and_then(|s| s.strip_suffix(')'))
        .is_some_and(|s| !s.is_empty() && !s.contains(['(', ')']))
}

fn accumulate(total: &mut Counts, row: &Counts) {
    for (&key, &value) in row {
        *total.entry(key).or_default() += value
    }
}

impl<'a> Statistics<'a> {
    fn observe_pen(&mut self, layer: &'a str, id: Option<&'a str>, path: &Path) {
        let Some(ends) = path.ends() else { return };
        if !self.transforms.iter().all(|s| translation(s)) {
            return;
        }
        let key = (layer, self.transforms.clone());
        let idx = *self.group_index.entry(key).or_insert_with(|| {
            self.groups.push(PenGroup {
                layer,
                pens: Vec::new(),
            });
            self.groups.len() - 1
        });
        self.groups[idx].pens.push(Pen {
            id: id.unwrap_or("(unnamed)"),
            ends,
        });
    }

    fn visit(
        &mut self,
        node: Node<'a, '_>,
        parent: &'a str,
        inherited: Paint<'a>,
    ) -> Result<(), String> {
        let tag = node.tag_name().name();
        if matches!(
            tag,
            "defs" | "mask" | "clipPath" | "metadata" | "title" | "desc"
        ) {
            return Ok(());
        }
        let id = node.attribute("id").filter(|s| !s.is_empty());
        let layer = id.filter(|_| tag == "g");
        if let Some(name) = layer {
            self.ancestors.push(name)
        }
        let name = layer.unwrap_or(parent);
        let transform = node.attribute("transform").filter(|s| !s.is_empty());
        if let Some(t) = transform {
            self.transforms.push(t)
        }
        let paint = inherited.inherit(node);
        if matches!(
            tag,
            "path" | "polygon" | "polyline" | "line" | "rect" | "circle" | "ellipse" | "paintLayer"
        ) {
            let path = if tag == "path" {
                let path = Path::parse(node.attribute("d").unwrap_or(""))?;
                if paint.stroke {
                    self.observe_pen(name, id, &path)
                }
                Some(path)
            } else {
                None
            };
            let row = paint.counts(path.as_ref());
            accumulate(&mut self.total, &row);
            accumulate(self.layers.entry(name).or_default(), &row);
            for &ancestor in &self.ancestors {
                accumulate(self.including_children.entry(ancestor).or_default(), &row);
            }
        }
        for child in node.children().filter(Node::is_element) {
            self.visit(child, name, paint)?
        }
        if transform.is_some() {
            self.transforms.pop();
        }
        if layer.is_some() {
            self.ancestors.pop();
        }
        Ok(())
    }

    fn continuations(&self) -> Vec<Value> {
        let mut candidates = Vec::new();
        for group in &self.groups {
            for (i, a) in group.pens.iter().enumerate() {
                for b in &group.pens[i + 1..] {
                    let gap = a
                        .ends
                        .iter()
                        .find_map(|start| b.ends.iter().find_map(|&end| start.continuation(end)));
                    if let Some(gap) = gap {
                        candidates
                            .push(json!({"layer":group.layer,"pens":[a.id,b.id],"gap_px":gap}));
                    }
                }
            }
        }
        candidates
    }
}

pub(super) fn element_counts(xml: &str) -> Result<Value, String> {
    let doc = Document::parse(xml).map_err(|e| format!("无法解析 SVG：{e}"))?;
    let mut stats = Statistics::default();
    stats.visit(
        doc.root_element(),
        "svg",
        Paint {
            role: "color",
            fill: true,
            stroke: false,
        },
    )?;
    Ok(json!({
        "total":stats.total,
        "layers":stats.layers,
        "including_children":stats.including_children,
        "continuation_candidates":stats.continuations()
    }))
}

fn keys<'a>(before: &'a Value, after: &'a Value) -> BTreeSet<&'a str> {
    [before, after]
        .into_iter()
        .filter_map(Value::as_object)
        .flat_map(|map| map.keys().map(String::as_str))
        .collect()
}

fn delta<'a>(before: &'a Value, after: &'a Value) -> BTreeMap<&'a str, i64> {
    keys(before, after)
        .into_iter()
        .map(|name| {
            let diff = after[name].as_i64().unwrap_or(0) - before[name].as_i64().unwrap_or(0);
            (name, diff)
        })
        .collect()
}

pub(super) fn changes(previous: &Value, current: &Value) -> Value {
    let before = &previous["including_children"];
    let after = &current["including_children"];
    let layers = keys(before, after)
        .into_iter()
        .map(|name| (name, delta(&before[name], &after[name])))
        .collect::<BTreeMap<_, _>>();
    json!({"total":delta(&previous["total"],&current["total"]),"including_children":layers})
}
