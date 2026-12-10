use kurbo::{Affine, BezPath, Circle, Ellipse, Point, Rect, Shape};
use std::collections::BTreeMap;

pub type Attrs = BTreeMap<String, String>;
pub type Result<T> = std::result::Result<T, String>;

pub fn attr<'a>(attrs: &'a Attrs, key: &str, default: &'a str) -> &'a str {
    attrs.get(key).map(String::as_str).unwrap_or(default)
}

pub fn number(text: &str) -> Result<f64> {
    text.trim()
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("无效数值：{text}"))
}

pub fn numbers(text: &str) -> Result<Vec<f64>> {
    text.split(|c: char| c == ',' || c.is_whitespace())
        .filter(|s| !s.is_empty())
        .map(number)
        .collect()
}

pub fn coord(text: &str, base: f64, origin: f64) -> Result<f64> {
    if let Some(p) = text.strip_suffix('%') {
        Ok(origin + number(p)? * base / 100.0)
    } else {
        number(text)
    }
}

pub fn opacity(text: &str) -> Result<f64> {
    Ok(coord(text, 1.0, 0.0)?.clamp(0.0, 1.0))
}

pub fn transform(value: Option<&String>) -> Result<Affine> {
    let Some(value) = value else {
        return Ok(Affine::IDENTITY);
    };
    let t: svgtypes::Transform = value
        .parse()
        .map_err(|e| format!("无效变换 {value}: {e}"))?;
    Ok(Affine::new([t.a, t.b, t.c, t.d, t.e, t.f]))
}

pub fn shape(tag: &str, a: &Attrs) -> Result<Option<BezPath>> {
    let v = |k| number(attr(a, k, "0"));
    let mut path = BezPath::new();
    match tag {
        "path" => {
            let d = attr(a, "d", "").trim();
            if !d.is_empty() {
                path = BezPath::from_svg(d).map_err(|e| format!("无效路径：{e:?}"))?;
            }
        }
        "circle" if v("r")? > 0.0 => {
            path = Circle::new((v("cx")?, v("cy")?), v("r")?).to_path(0.002)
        }
        "ellipse" if v("rx")? > 0.0 && v("ry")? > 0.0 => {
            path = Ellipse::new((v("cx")?, v("cy")?), (v("rx")?, v("ry")?), 0.0).to_path(0.002)
        }
        "circle" | "ellipse" => (),
        "rect" => {
            let (x, y, w, h) = (v("x")?, v("y")?, v("width")?, v("height")?);
            if w > 0.0 && h > 0.0 {
                let rx = number(attr(a, "rx", attr(a, "ry", "0")))?.clamp(0.0, w / 2.0);
                let ry = number(attr(a, "ry", attr(a, "rx", "0")))?.clamp(0.0, h / 2.0);
                if rx == 0.0 || ry == 0.0 {
                    path = Rect::new(x, y, x + w, y + h).to_path(0.01);
                } else {
                    let r = x + w;
                    let b = y + h;
                    let d=format!("M {} {y} H {} A {rx} {ry} 0 0 1 {r} {} V {} A {rx} {ry} 0 0 1 {} {b} H {} A {rx} {ry} 0 0 1 {x} {} V {} A {rx} {ry} 0 0 1 {} {y} Z",x+rx,r-rx,y+ry,b-ry,r-rx,x+rx,b-ry,y+ry,x+rx);
                    path = BezPath::from_svg(&d).map_err(|e| format!("{e:?}"))?;
                }
            }
        }
        "line" => {
            path.move_to((v("x1")?, v("y1")?));
            path.line_to((v("x2")?, v("y2")?));
        }
        "polygon" | "polyline" => {
            let pts = numbers(attr(a, "points", ""))?;
            if pts.len() % 2 != 0 {
                return Err("无效的点坐标".into());
            }
            for (i, p) in pts.chunks_exact(2).enumerate() {
                if i == 0 {
                    path.move_to((p[0], p[1]));
                } else {
                    path.line_to((p[0], p[1]));
                }
            }
            if !pts.is_empty() && tag == "polygon" {
                path.close_path();
            }
        }
        _ => return Ok(None),
    }
    Ok(Some(path))
}

pub fn max_scale(m: Affine) -> f64 {
    let [a, b, c, d, _, _] = m.as_coeffs();
    let u = a * a + b * b;
    let v = c * c + d * d;
    ((u + v + (u - v).hypot(2.0 * (a * c + b * d))) * 0.5).sqrt()
}

pub fn extent(points: &[Point]) -> Rect {
    let mut rect = Rect::from_points(points[0], points[0]);
    for &p in &points[1..] {
        rect = rect.union_pt(p)
    }
    rect
}
