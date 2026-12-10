use crate::{brush::Spine, geometry::Result, Scene};
use kurbo::{Affine, Rect};
use serde_json::{json, Value};
use std::collections::BTreeMap;

fn add_counts(to: &mut BTreeMap<String, u64>, from: &BTreeMap<String, u64>) {
    for (k, c) in from {
        *to.entry(k.clone()).or_default() += c
    }
}
#[derive(Default)]
struct Counts {
    elements: u64,
    brushes: BTreeMap<String, u64>,
    roles: BTreeMap<String, u64>,
}
impl Scene {
    pub fn inspect(&self, region: Option<[u64; 4]>, objects: bool) -> Result<Value> {
        let [w, h] = self.output_size(1.)?;
        // Inspection can cover an arbitrarily large document and only checks the native bounds.
        if let Some([x, y, r, b]) = region {
            if r == 0
                || b == 0
                || x.checked_add(r).is_none_or(|v| v > w)
                || y.checked_add(b).is_none_or(|v| v > h)
            {
                return Err("区域超出原稿".into());
            }
        }
        let roi = region
            .map(|[x, y, w, h]| Rect::new(x as f64, y as f64, (x + w) as f64, (y + h) as f64));
        struct Walk<'a> {
            scene: &'a Scene,
            fit: Affine,
            roi: Option<Rect>,
            objects: bool,
            rows: Vec<Value>,
        }
        impl Walk<'_> {
            fn visit(
                &mut self,
                i: usize,
                order: usize,
                depth: usize,
                pad: [f64; 2],
                parent_visible: bool,
                parent_role: Option<&str>,
            ) -> Counts {
                let n = &self.scene.nodes[i];
                let m = self.fit * n.world;
                let b = m
                    .transform_rect_bbox(n.paint_bounds)
                    .inflate(pad[0], pad[1])
                    .expand();
                let mut counts = Counts::default();
                if self
                    .roi
                    .is_some_and(|r| r.x0 >= b.x1 || r.x1 <= b.x0 || r.y0 >= b.y1 || r.y1 <= b.y0)
                {
                    return counts;
                }
                let visible = parent_visible && n.layer_visible();
                let role = n
                    .attrs
                    .get("data-paint-role")
                    .map(String::as_str)
                    .or(parent_role);
                let shape = n.path.is_some();
                let role = role.or(if shape { Some("color") } else { None });
                let pos = self.rows.len();
                let include = self.objects || !shape;
                if include {
                    self.rows.push(Value::Null)
                }
                if shape {
                    counts.elements += 1;
                    counts.roles.insert(role.unwrap().into(), 1);
                    if let Some(name) = &n.brush_name {
                        counts.brushes.insert(name.clone(), 1);
                    }
                }
                let [a, b1, c, d, _, _] = m.as_coeffs();
                let halo = 4. * n.blur;
                let child_pad = [
                    pad[0] + halo * (a.abs() + c.abs()),
                    pad[1] + halo * (b1.abs() + d.abs()),
                ];
                for (j, &child) in n.painted.iter().enumerate() {
                    let sub = self.visit(child, j, depth + 1, child_pad, visible, role);
                    counts.elements += sub.elements;
                    add_counts(&mut counts.roles, &sub.roles);
                    add_counts(&mut counts.brushes, &sub.brushes);
                }
                if include {
                    let label = match n.tag.as_str() {
                        "g" => "图层组",
                        "path" => "路径",
                        "rect" => "矩形",
                        "ellipse" => "椭圆",
                        "circle" => "圆",
                        "polyline" => "折线",
                        "polygon" => "多边形",
                        "line" => "直线",
                        k => k,
                    };
                    let name = n
                        .label
                        .clone()
                        .or_else(|| n.attrs.get("id").cloned())
                        .unwrap_or_else(|| format!("{label} {}", order + 1));
                    let mut row = json!({"id":n.attrs.get("id"),"address":n.address,"parent":n.parent.map(|j|&self.scene.nodes[j].address),"name":name,"type":n.tag,"order":order,"depth":depth,"visible":visible,"role":role,"brush":n.brush_name,"bounds":[b.x0 as i64,b.y0 as i64,b.width() as i64,b.height() as i64],"elements":counts.elements,"roles":counts.roles,"brushes":counts.brushes});
                    for k in ["clipTo", "alphaTo", "edgeProfile"] {
                        if let Some(v) = n.attrs.get(&format!("nib:{k}")) {
                            row[k] = json!(v)
                        }
                    }
                    if self.roi.is_some()
                        && !shape
                        && n.tag != "adjustmentLayer"
                        && counts.elements == 0
                    {
                        self.rows.truncate(pos)
                    } else {
                        self.rows[pos] = row
                    }
                }
                counts
            }
        }
        let mut walk = Walk {
            scene: self,
            fit: Affine::scale_non_uniform(w as f64 / self.width, h as f64 / self.height)
                * self.fit(),
            roi,
            objects,
            rows: vec![],
        };
        let count = walk.visit(0, 0, 0, [0., 0.], true, None);
        let mut usage = BTreeMap::<String, u64>::new();
        let mut pens = 0;
        let mut fills = 0;
        for n in &self.nodes {
            if n.path.is_some() {
                if let Some(k) = &n.brush_name {
                    *usage.entry(k.clone()).or_default() += 1;
                    if n.brush.is_some() {
                        pens += 1
                    } else {
                        fills += 1
                    }
                }
            }
        }
        let mut bindings = self.shaders.bindings().collect::<Vec<_>>();
        bindings.sort_by(|a, b| a.address.cmp(&b.address));
        let stats = json!({"paths":self.nodes.iter().filter(|n|n.tag=="path").count(),"groups":self.nodes.iter().filter(|n|n.tag=="g").count(),"gradients":self.nodes.iter().filter(|n|n.tag.ends_with("Gradient")).count(),"brushes":pens,"shapeBrushes":fills,"usage":usage});
        Ok(
            json!({"resources":self.shaders.resources,"bindings":bindings,"size":[w,h],"viewBox":[self.view.x0,self.view.y0,self.view.width(),self.view.height()],"region":region,"elements":count.elements,"documentStats":stats,"presets":self.preset_info,"layers":walk.rows}),
        )
    }
    pub fn routes(
        &self,
        ids: &[String],
        region: Option<[u64; 4]>,
        radius: u64,
    ) -> Result<(Value, [u64; 4])> {
        let [w, h] = self.output_size(1.)?;
        let [x, y, rw, rh] = region.unwrap_or([0, 0, w, h]);
        if rw == 0
            || rh == 0
            || x.checked_add(rw).is_none_or(|v| v > w)
            || y.checked_add(rh).is_none_or(|v| v > h)
        {
            return Err("诊断区域超出原图".into());
        }
        let fit =
            Affine::scale_non_uniform(w as f64 / self.width, h as f64 / self.height) * self.fit();
        let mut routes = Vec::new();
        let mut bounds = None;
        for id in ids {
            let i = *self
                .ids
                .get(id)
                .ok_or_else(|| format!("找不到绘画对象 {id}"))?;
            let n = &self.nodes[i];
            let d = n.a("d", "");
            if n.tag != "path"
                || n.s("stroke", "none") == "none"
                || d.contains(['z', 'Z'])
                || d.matches(['M', 'm']).count() != 1
            {
                return Err(format!("{id} 需要有 ID 的开放描边路径"));
            }
            let mut parent = Some(i);
            while let Some(j) = parent {
                if !self.nodes[j].visible() {
                    return Err(format!("{id} 所在图层已隐藏"));
                }
                parent = self.nodes[j].parent;
            }
            let line = Spine::new(n.path.as_ref().unwrap())?;
            if line.length < 1e-5 {
                return Err(format!("{id} 笔路为空"));
            }
            let m = fit * n.world;
            let [a, b, c, d, _, _] = m.as_coeffs();
            let scale = (a * a + b * b + c * c + d * d).sqrt();
            let count = (line.length * scale / 2.).ceil().clamp(2., 24000.) as usize;
            let mut points = Vec::new();
            let mut j = 0;
            for i in 0..=count {
                let t = i as f64 / count as f64;
                let s = t * line.length;
                let (pos, normal) = line.at(s);
                let p = m * pos;
                if p.x < x as f64
                    || p.x >= (x + rw) as f64
                    || p.y < y as f64
                    || p.y >= (y + rh) as f64
                {
                    continue;
                }
                let tx = a * normal.y - c * normal.x;
                let ty = b * normal.y - d * normal.x;
                let speed = tx.hypot(ty);
                if speed == 0. {
                    continue;
                }
                let present = n.brush.as_ref().is_none_or(|b| {
                    while j + 1 < b.segments.len() && b.segments[j].b.s < s {
                        j += 1
                    }
                    b.segments.get(j).is_some_and(|seg| {
                        s >= seg.a.s - 1e-6
                            && s <= seg.b.s + 1e-6
                            && seg.a.load.max(seg.b.load) > 0.02
                    })
                });
                points.push(json!([t, p.x, p.y, -ty / speed, tx / speed, present]));
                bounds = Some(bounds.map_or(Rect::from_points(p, p), |r: Rect| r.union_pt(p)));
            }
            if points.is_empty() {
                return Err(format!("{id} 在选区内没有笔路"));
            }
            routes.push(json!({"id":id,"points":points}));
        }
        let b = bounds
            .ok_or("没有待诊断的笔路")?
            .expand()
            .inflate((radius + 12) as f64, (radius + 12) as f64)
            .intersect(Rect::new(0., 0., w as f64, h as f64));
        let [l, t, r, b] = [b.x0, b.y0, b.x1, b.y1].map(|v| v as u64);
        Ok((
            json!({"size":[w,h],"box":[l,t,r,b],"routes":routes}),
            [l, t, r - l, b - t],
        ))
    }
}
