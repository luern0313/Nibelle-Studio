use crate::geometry::{attr, number, Attrs, Result};
use kurbo::{BezPath, CubicBez, ParamCurve, ParamCurveDeriv, Point, Vec2};

#[derive(Clone, Copy)]
pub struct Station {
    pub p: Point,
    pub s: f64,
    pub left: f64,
    pub right: f64,
    pub load: f64,
    pub pressure: f64,
}
#[derive(Clone)]
pub struct Segment {
    pub a: Station,
    pub b: Station,
    pub radius: f64,
    pub caps: [u32; 2],
    pub planes: [Option<Vec2>; 2],
}
pub struct Brush {
    pub length: f64,
    pub segments: Vec<Segment>,
    pub seed: u32,
    pub paper: [f32; 4],
    pub extent: f64,
}
struct Span {
    curve: usize,
    start: f64,
    end: f64,
    t0: f64,
    t1: f64,
}
pub(crate) struct Spine {
    curves: Vec<CubicBez>,
    spans: Vec<Span>,
    pub length: f64,
}
impl Spine {
    pub fn new(path: &BezPath) -> Result<Self> {
        let mut line = Self {
            curves: Vec::new(),
            spans: Vec::new(),
            length: 0.,
        };
        for seg in path.segments() {
            let c = seg.to_cubic();
            let net = c.p0.distance(c.p1) + c.p1.distance(c.p2) + c.p2.distance(c.p3);
            if net < 1e-7 {
                continue;
            }
            let count = (net / 1.25).ceil().max(8.) as usize;
            if count > 50000 || line.spans.len() + count > 150000 {
                return Err("单笔过长，请在提笔处分段".into());
            }
            let mut prev = c.p0;
            for i in 1..=count {
                let t = i as f64 / count as f64;
                let p = c.eval(t);
                let end = line.length + p.distance(prev);
                if end - line.length > 1e-9 {
                    line.spans.push(Span {
                        curve: line.curves.len(),
                        start: line.length,
                        end,
                        t0: (i - 1) as f64 / count as f64,
                        t1: t,
                    });
                }
                line.length = end;
                prev = p;
            }
            line.curves.push(c);
        }
        Ok(line)
    }
    pub fn at(&self, s: f64) -> (Point, Vec2) {
        let i = self
            .spans
            .partition_point(|p| p.end < s)
            .min(self.spans.len() - 1);
        let p = &self.spans[i];
        let c = self.curves[p.curve];
        let t = p.t0 + (p.t1 - p.t0) * ((s - p.start) / (p.end - p.start)).clamp(0., 1.);
        let mut tangent = c.deriv().eval(t).to_vec2();
        if tangent.hypot() < 1e-8 {
            tangent = c.eval(p.t1) - c.eval(p.t0)
        }
        let normal = Vec2::new(-tangent.y, tangent.x) / tangent.hypot().max(1e-12);
        (c.eval(t), normal)
    }
}
fn smooth(x: f64) -> f64 {
    let t = x.clamp(0., 1.);
    t * t * (3. - 2. * t)
}
fn noise(seed: u32, stream: u32, s: f64, period: f64) -> f64 {
    let q = s / period;
    let i = q.floor() as i32;
    let rand = |i: i32| {
        let mut n = seed
            ^ stream.wrapping_add(1).wrapping_mul(0x9e3779b1)
            ^ (i as u32).wrapping_add(1).wrapping_mul(0x85ebca6b);
        n = (n ^ (n >> 16)).wrapping_mul(0x21f0aaad);
        n = (n ^ (n >> 15)).wrapping_mul(0x735a2d97);
        (n ^ (n >> 15)) as f64 / 4294967296.
    };
    let a = rand(i);
    (a + (rand(i + 1) - a) * smooth(q - q.floor())) * 2. - 1.
}
pub fn pairs(value: &str) -> Result<Vec<(f64, f64)>> {
    value
        .split_whitespace()
        .map(|w| {
            let (t, v) = w
                .split_once(':')
                .ok_or_else(|| format!("无效的采样点 {w}"))?;
            Ok((number(t)?, number(v)?))
        })
        .collect()
}
pub fn profile(value: &str, max: f64) -> Result<Vec<(f64, f64)>> {
    let p = pairs(value)?;
    if p.first().map(|a| a.0) != Some(0.)
        || p.last().map(|a| a.0) != Some(1.)
        || p.windows(2).any(|w| w[0].0 >= w[1].0)
        || p.iter().any(|v| v.1 < 0. || v.1 > max)
    {
        return Err("曲线采样点必须从 0 递增至 1，且数值在允许范围内".into());
    }
    Ok(p)
}
pub fn sample(table: &[(f64, f64)], t: f64) -> f64 {
    let k = table.partition_point(|p| p.0 < t);
    if k == 0 {
        return table[0].1;
    }
    if k == table.len() {
        return table[k - 1].1;
    }
    let (a, b) = (table[k - 1], table[k]);
    a.1 + (b.1 - a.1) * smooth((t - a.0) / (b.0 - a.0))
}
pub fn validate(params: &Attrs) -> Result<()> {
    for (key, value) in params {
        let bounds = match key.as_str() {
            "pressure" => {
                profile(value, 8.)?;
                continue;
            }
            "ink" => {
                profile(value, 1.)?;
                continue;
            }
            "start" | "end" => {
                cap(value)?;
                continue;
            }
            "gaps" => {
                let p = pairs(value)?;
                if p.iter().any(|&(a, b)| a < 0. || b > 1. || a >= b)
                    || p.windows(2).any(|v| v[0].1 > v[1].0)
                {
                    return Err("无效断墨区间".into());
                }
                continue;
            }
            "seed" => continue,
            "edgeBlur" => (0., 64.),
            "wander" => (0., 20.),
            "stride" => (0.5, 200.),
            "grain" => (0.25, 100.),
            "bias" => (-0.85, 0.85),
            "roughness" => (0., 0.9),
            "variation" => (0., 0.85),
            "dryness" | "flow" | "tooth" => (0., 1.),
            "paperScale" => (0.3, 15.),
            _ => return Err(format!("未知笔刷参数 {key}")),
        };
        let n = number(value)?;
        if n < bounds.0 || n > bounds.1 {
            return Err(format!("笔刷参数 {key} 超出范围"));
        }
    }
    Ok(())
}
fn cap(s: &str) -> Result<(&str, f64)> {
    let (name, len) = s.split_once(':').unwrap_or((s, "3"));
    if !matches!(name, "cut" | "join" | "blunt" | "light" | "lift") {
        return Err(format!("无效的起收笔 {name}"));
    }
    let len = number(len)?;
    if !(0.0..=10000.).contains(&len) {
        return Err("收锋长度超出范围".into());
    }
    Ok((name, len))
}
pub fn prepare(id: &str, path: &BezPath, width: f64, cfg: &Attrs) -> Result<Brush> {
    let line = Spine::new(path)?;
    let setting = |k, default, lo, hi| -> Result<f64> {
        let n = number(attr(cfg, k, default))?;
        if n < lo || n > hi {
            return Err(format!("笔刷参数 {k} 超出范围"));
        }
        Ok(n)
    };
    let wander = setting("wander", "0", 0., 20.)?;
    let stride = setting("stride", "16", 0.5, 200.)?;
    let grain = setting("grain", "3", 0.25, 100.)?;
    let variation = setting("variation", "0", 0., 0.85)?;
    let rough = setting("roughness", "0", 0., 0.9)?;
    let bias = setting("bias", "0", -0.85, 0.85)?;
    let flow = setting("flow", "1", 0., 1.)?;
    let seed_text = format!("{}|{}|0", id, attr(cfg, "seed", "0"));
    let seed = seed_text.chars().fold(2166136261u32, |h, c| {
        let mut units = [0; 2];
        (h ^ c.encode_utf16(&mut units)[0] as u32).wrapping_mul(16777619)
    });
    let mut brush = Brush {
        length: line.length,
        segments: Vec::new(),
        seed,
        extent: 0.,
        paper: [
            setting("dryness", "0", 0., 1.)? as f32,
            setting("tooth", "0", 0., 1.)? as f32,
            setting("paperScale", "1.7", 0.3, 15.)? as f32,
            (grain * 1.8).max(1.5) as f32,
        ],
    };
    if !(0.01..=1000.).contains(&width) {
        return Err("无效的笔宽".into());
    }
    let pressure = profile(attr(cfg, "pressure", "0:1 1:1"), 8.)?;
    let ink = profile(attr(cfg, "ink", "0:1 1:1"), 1.)?;
    let caps = [
        cap(attr(cfg, "start", "cut"))?,
        cap(attr(cfg, "end", "cut"))?,
    ];
    let gaps = pairs(attr(cfg, "gaps", ""))?;
    if gaps.iter().any(|&(a, b)| a < 0. || b > 1. || a >= b)
        || gaps.windows(2).any(|w| w[0].1 > w[1].0)
    {
        return Err("无效的断墨区间".into());
    }
    let length = line.length;
    if length < 1e-5 {
        return Ok(brush);
    }
    let mut intervals = Vec::new();
    let mut s = 0.;
    for (a, b) in gaps {
        if a * length > s {
            intervals.push((s, a * length))
        }
        s = b * length;
    }
    if s < length {
        intervals.push((s, length))
    }
    for &(lo, hi) in &intervals {
        let station = |s: f64| {
            let (p, n) = line.at(s);
            let t = s / length;
            let offset = wander
                * smooth(s.min(length - s) / (length * 0.21).min(stride * 0.65))
                * noise(seed, 0, s, stride);
            let mut radius = width
                * 0.5
                * sample(&pressure, t)
                * (1. + variation * noise(seed, 1, s, stride * 0.73));
            let mut load = sample(&ink, t) * flow;
            for ((style, len), from) in caps.into_iter().zip([s, length - s]) {
                let r = if len == 0. { 1. } else { smooth(from / len) };
                match style {
                    "lift" => radius *= r,
                    "light" => {
                        radius *= 0.55 + 0.45 * r;
                        load *= 0.45 + 0.55 * r
                    }
                    _ => (),
                }
            }
            let fade = (width * 1.8).min((hi - lo) * 0.25);
            if lo > 0. {
                radius *= smooth((s - lo) / fade)
            }
            if hi < length {
                radius *= smooth((hi - s) / fade)
            }
            Station {
                p: p + n * offset,
                s,
                load,
                pressure: sample(&pressure, t),
                left: radius * (1. + rough * (1. + bias) * noise(seed, 2, s, grain)).max(0.1),
                right: radius
                    * (1. + rough * (1. - bias) * noise(seed, 3, s, grain * 1.17)).max(0.1),
            }
        };
        let n = ((hi - lo) / (grain / 3.).clamp(0.23, 1.5)).ceil().max(2.) as usize;
        if n > 180000 {
            return Err("单笔过长，请在提笔处分段".into());
        }
        let mut stops: Vec<_> = (0..=n)
            .map(|i| lo + (hi - lo) * i as f64 / n as f64)
            .collect();
        stops.extend(
            pressure
                .iter()
                .chain(ink.iter())
                .map(|p| p.0 * length)
                .chain([caps[0].1, length - caps[1].1])
                .filter(|s| *s > lo && *s < hi),
        );
        stops.sort_by(f64::total_cmp);
        // Compare against the last retained station, including across clusters
        // of pressure, ink and cap stops that coincide with regular samples.
        stops.dedup_by(|s, prev| (*s - *prev).abs() < 1e-8);
        if intervals.len() == 1 {
            brush.segments.reserve_exact(stops.len() - 1);
        }
        let mut a = station(lo);
        let mut previous: Option<usize> = None;
        let tip = |name: &str| match name {
            "blunt" => 1,
            "join" => 2,
            _ => 0,
        };
        for &s in &stops[1..] {
            let b = station(s);
            let r = a.left.max(a.right).max(b.left).max(b.right);
            let mut seg = Segment {
                a,
                b,
                radius: r,
                caps: [
                    if a.s == lo {
                        if lo == 0. {
                            tip(caps[0].0)
                        } else {
                            0
                        }
                    } else {
                        1
                    },
                    if s == hi {
                        if hi == length {
                            tip(caps[1].0)
                        } else {
                            0
                        }
                    } else {
                        1
                    },
                ],
                planes: [None, None],
            };
            if let Some(i) = previous {
                let prev = &mut brush.segments[i];
                let dir = |a: Point, b: Point| {
                    let v = b - a;
                    v / v.hypot().max(1e-12)
                };
                let plane = dir(prev.a.p, prev.b.p) + dir(a.p, b.p);
                prev.planes[1] = Some(plane);
                seg.planes[0] = Some(plane);
            }
            previous = Some(brush.segments.len());
            brush.segments.push(seg);
            brush.extent = brush.extent.max(r);
            a = b;
        }
    }
    brush.extent += wander + 1.;
    Ok(brush)
}
