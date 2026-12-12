use crate::brush::{self, Brush};
use crate::geometry::*;
use kurbo::{Affine, BezPath, ParamCurve, ParamCurveArclen, Point, Rect, Shape};
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

const NIB: &str = "urn:nibsvg:brush:1";
const SVG: &str = "http://www.w3.org/2000/svg";
const STYLE: &[&str] = &[
    "fill",
    "fill-opacity",
    "fill-rule",
    "clip-rule",
    "stroke",
    "stroke-opacity",
    "stroke-width",
    "stroke-linejoin",
    "stroke-linecap",
    "stroke-miterlimit",
    "stroke-dasharray",
    "stroke-dashoffset",
    "color",
    "visibility",
];
const PEN: &[&str] = &[
    "wander",
    "stride",
    "roughness",
    "grain",
    "bias",
    "variation",
    "dryness",
    "flow",
    "tooth",
    "paperScale",
    "pressure",
    "ink",
    "start",
    "end",
    "gaps",
    "seed",
];
pub struct Node {
    pub tag: String,
    pub attrs: Attrs,
    pub style: Attrs,
    pub path: Option<BezPath>,
    pub brush: Option<Brush>,
    pub matrix: Affine,
    pub world: Affine,
    pub parent: Option<usize>,
    pub children: Vec<usize>,
    pub painted: Vec<usize>,
    pub bounds: Rect,
    pub paint_bounds: Rect,
    pub blur: f64,
    pub profile: Vec<[f32; 6]>,
    pub clip: Option<usize>,
    pub mask: Option<usize>,
    pub clip_to: Option<usize>,
    pub alpha_to: Option<usize>,
    pub role: String,
    pub address: String,
    pub in_defs: bool,
    pub brush_name: Option<String>,
    pub label: Option<String>,
}
impl Node {
    pub fn a<'a>(&'a self, k: &str, default: &'a str) -> &'a str {
        attr(&self.attrs, k, default)
    }
    pub fn s<'a>(&'a self, k: &str, default: &'a str) -> &'a str {
        attr(&self.style, k, default)
    }
    pub fn paint_value(&self, mode: &str) -> &str {
        match self.s(mode, if mode == "fill" { "black" } else { "none" }) {
            "currentColor" => self.s("color", "black"),
            value => value,
        }
    }
    pub(crate) fn dashes(&self) -> Result<Option<(f64, Vec<f64>)>> {
        let Some(value) = self.style.get("stroke-dasharray").filter(|s| *s != "none") else {
            return Ok(None);
        };
        let mut pattern = numbers(value)?;
        if pattern.iter().any(|v| *v < 0.) {
            return Err("虚线长度不能为负".into());
        }
        if !pattern.iter().any(|v| *v > 0.) {
            return Ok(None);
        }
        if pattern.len() % 2 == 1 {
            pattern.extend_from_within(..);
        }
        Ok(Some((number(self.s("stroke-dashoffset", "0"))?, pattern)))
    }
    pub fn visible(&self) -> bool {
        self.a("display", "") != "none"
            && !matches!(self.s("visibility", "visible"), "hidden" | "collapse")
    }
    pub fn layer_visible(&self) -> bool {
        self.a("display", "") != "none"
            && !matches!(self.a("visibility", "visible"), "hidden" | "collapse")
    }
}
#[derive(Clone, Default, Deserialize)]
pub struct ViewState {
    #[serde(default)]
    pub bypass: Vec<String>,
    #[serde(default)]
    pub enable: Vec<String>,
    #[serde(default)]
    pub alpha: bool,
    #[serde(default)]
    pub delta: Option<String>,
    #[serde(default)]
    pub guide: Option<String>,
    #[serde(default, rename = "dependencyHidden")]
    pub dependency_hidden: Vec<String>,
    #[serde(default, rename = "dependencyVisible")]
    pub dependency_visible: Vec<String>,
    #[serde(default)]
    pub hidden: Vec<String>,
    #[serde(default)]
    pub visible: Vec<String>,
    #[serde(default)]
    pub order: HashMap<String, Vec<String>>,
    #[serde(default)]
    pub thumbnail: Option<String>,
    #[serde(default)]
    pub coverage: Option<CoveragePreview>,
}
#[derive(Clone, Deserialize)]
pub struct CoveragePreview {
    pub owner: String,
    pub kind: CoverageKind,
}
#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CoverageKind {
    ClipPath,
    Mask,
    ClipTo,
    AlphaTo,
}
pub struct Scene {
    pub shaders: crate::program::Library,
    pub width: f64,
    pub height: f64,
    pub view: Rect,
    pub aspect: String,
    pub nodes: Vec<Node>,
    pub ids: HashMap<String, usize>,
    pub addresses: HashMap<String, usize>,
    pub preset_info: serde_json::Value,
}
#[derive(Clone, Default)]
struct Preset {
    base: String,
    kind: String,
    params: Attrs,
    label: Option<String>,
    sources: Attrs,
}
#[derive(Clone)]
struct ActiveBrush {
    name: String,
    kind: String,
    overrides: Attrs,
}
fn xml_attrs(el: roxmltree::Node) -> Result<(Attrs, Attrs)> {
    let (mut a, mut nib) = (Attrs::new(), Attrs::new());
    for item in el.attributes() {
        let dst = if matches!(item.namespace(), Some(NIB | crate::package::NS)) {
            &mut nib
        } else {
            &mut a
        };
        dst.insert(item.name().into(), item.value().into());
    }
    if let Some(style) = a.remove("style") {
        for kv in style.split(';').filter(|s| !s.trim().is_empty()) {
            let (k, v) = kv.split_once(':').ok_or("无效的 style")?;
            a.insert(k.trim().into(), v.trim().into());
        }
    }
    Ok((a, nib))
}
fn presets(root: roxmltree::Node) -> Result<HashMap<String, Preset>> {
    let catalog: serde_json::Value =
        serde_json::from_str(include_str!("../../shared/brushes-v1.json"))
            .map_err(|e| e.to_string())?;
    let mut raw = HashMap::new();
    for (id, def) in catalog["presets"].as_object().unwrap() {
        let params = def["params"]
            .as_object()
            .unwrap()
            .iter()
            .map(|(k, v)| {
                (
                    k.clone(),
                    v.as_str()
                        .map(String::from)
                        .unwrap_or_else(|| v.to_string()),
                )
            })
            .collect();
        raw.insert(
            id.clone(),
            Preset {
                kind: def["kind"].as_str().unwrap_or("").into(),
                base: def["extends"].as_str().unwrap_or("").into(),
                params,
                label: def["label"].as_str().map(str::to_owned),
                ..Default::default()
            },
        );
    }
    for d in root.descendants().filter(|e| {
        e.is_element()
            && matches!(e.tag_name().namespace(), Some(NIB | crate::package::NS))
            && e.tag_name().name() == "preset"
    }) {
        if d.parent_element().and_then(|p| p.parent_element()) != Some(root)
            || d.parent_element().unwrap().tag_name().name() != "defs"
        {
            return Err("预设应在根元素的 defs 内".into());
        }
        let (mut a, nib) = xml_attrs(d)?;
        let id = a.remove("id").ok_or("笔刷需要 id")?;
        if id.is_empty()
            || id.contains(char::is_whitespace)
            || id.starts_with("sys-")
            || raw.contains_key(&id)
            || !nib.is_empty()
        {
            return Err(format!("无效或重复的预设 {id}"));
        }
        a.remove("texture");
        let base = a.remove("extends").unwrap_or("sys-pen".into());
        let label = a.remove("label");
        raw.insert(
            id,
            Preset {
                base,
                params: a,
                kind: String::new(),
                label,
                ..Default::default()
            },
        );
    }
    let mut resolved = HashMap::new();
    for id in raw.keys() {
        let mut chain = Vec::new();
        let mut cur = id.as_str();
        while !cur.is_empty() && !resolved.contains_key(cur) {
            if chain.contains(&cur) {
                return Err(format!("笔刷循环继承 {cur}"));
            }
            chain.push(cur);
            cur = &raw
                .get(cur)
                .ok_or_else(|| format!("未知父笔刷 {cur}"))?
                .base;
        }
        let mut parent: Preset = resolved.get(cur).cloned().unwrap_or_default();
        for name in chain.into_iter().rev() {
            let d = &raw[name];
            if !d.kind.is_empty() {
                parent.kind = d.kind.clone()
            }
            for k in d.params.keys() {
                if matches!(k.as_str(), "seed" | "gaps")
                    || (k != "edgeBlur" && (parent.kind == "shape" || !PEN.contains(&k.as_str())))
                {
                    return Err(format!("不支持的笔刷预设参数 {k}"));
                }
            }
            brush::validate(&d.params).map_err(|e| format!("{name} · {e}"))?;
            parent.base = d.base.clone();
            parent.label = d.label.clone();
            for k in d.params.keys() {
                parent.sources.insert(k.clone(), name.into());
            }
            parent.params.extend(d.params.clone());
            resolved.insert(name.to_owned(), parent.clone());
        }
    }
    Ok(resolved)
}
fn outline_profile(path: &BezPath, text: &str) -> Result<(Vec<[f32; 6]>, f64)> {
    let stops = brush::profile(text, 64.)?;
    if stops[0].1 != stops.last().unwrap().1 {
        return Err("edgeProfile 闭合处柔度须一致".into());
    }
    let mut edges = Vec::new();
    let mut contour = BezPath::new();
    for &el in path.elements() {
        use kurbo::PathEl::*;
        if matches!(el, MoveTo(_)) && !contour.is_empty() {
            return Err("edgeProfile 需要闭合子路径".into());
        }
        contour.push(el);
        if !matches!(el, ClosePath) {
            continue;
        }
        let segs: Vec<_> = contour.segments().map(|s| (s, s.arclen(0.001))).collect();
        let length: f64 = segs.iter().map(|s| s.1).sum();
        let count = (length / 1.5).ceil() as usize;
        if edges.len() + count > 150000 {
            return Err("edgeProfile 轮廓过长".into());
        }
        if count > 0 {
            let mut j = 0;
            let mut base = 0.;
            let mut a = segs[0].0.start();
            for i in 1..=count {
                let t = i as f64 / count as f64;
                let s = t * length;
                while j + 1 < segs.len() && base + segs[j].1 < s {
                    base += segs[j].1;
                    j += 1
                }
                let seg = segs[j].0;
                let b = seg.eval(seg.inv_arclen((s - base).max(0.), 0.001));
                edges.push([
                    a.x as f32,
                    a.y as f32,
                    b.x as f32,
                    b.y as f32,
                    brush::sample(&stops, (i - 1) as f64 / count as f64) as f32,
                    brush::sample(&stops, t) as f32,
                ]);
                a = b;
            }
        }
        contour = BezPath::new();
    }
    if edges.is_empty() || !contour.is_empty() {
        return Err("edgeProfile 需要闭合填色路径".into());
    }
    Ok((edges, stops.iter().map(|v| v.1).fold(0., f64::max)))
}
impl Scene {
    pub fn parse(text: &str) -> Result<Self> {
        Self::parse_resources(text, &Default::default())
    }
    pub fn parse_resources(
        text: &str,
        files: &std::collections::BTreeMap<String, Vec<u8>>,
    ) -> Result<Self> {
        let doc = roxmltree::Document::parse(text).map_err(|e| format!("无效的 SVG 文件：{e}"))?;
        let root = doc.root_element();
        if root.tag_name().name() != "svg" || root.tag_name().namespace() != Some(SVG) {
            return Err("文件需要有效的 SVG 根元素".into());
        }
        if root
            .attribute("data-nibsvg-version")
            .is_some_and(|v| !matches!(v, "1" | "2"))
        {
            return Err("不支持的 NibSVG 版本".into());
        }
        let vb = numbers(root.attribute("viewBox").unwrap_or(""))?;
        if !vb.is_empty() && vb.len() != 4 {
            return Err("viewBox 需要四个数值".into());
        }
        let dim = |k, default| match root.attribute(k) {
            Some(s) if !s.ends_with('%') => number(s.trim_end_matches("px")),
            _ => Ok(default),
        };
        let w = dim("width", vb.get(2).copied().unwrap_or(300.))?;
        let h = dim("height", vb.get(3).copied().unwrap_or(150.))?;
        let view = if vb.is_empty() {
            Rect::new(0., 0., w, h)
        } else {
            Rect::new(vb[0], vb[1], vb[0] + vb[2], vb[1] + vb[3])
        };
        if w <= 0. || h <= 0. || view.width() <= 0. || view.height() <= 0. {
            return Err("画布尺寸无效".into());
        }
        let presets = presets(root)?;
        let mut info = serde_json::Map::new();
        for (name, p) in &presets {
            let params = p
                .params
                .iter()
                .map(|(k, v)| {
                    let value = if p.sources[k].starts_with("sys-") {
                        serde_json::from_str(v).unwrap_or_else(|_| v.clone().into())
                    } else {
                        v.clone().into()
                    };
                    (k.clone(), value)
                })
                .collect::<serde_json::Map<_, _>>();
            let mut entry = serde_json::json!({"kind":p.kind,"label":p.label.as_deref().unwrap_or(name),"origin":if name.starts_with("sys-"){"system"}else{"file"},"params":params,"paramSources":p.sources});
            #[cfg(target_arch = "wasm32")]
            {
                entry["hasLabel"] = p.label.is_some().into();
            }
            if !p.base.is_empty() {
                entry["base"] = p.base.clone().into()
            }
            info.insert(name.clone(), entry);
        }
        let mut scene = Self {
            shaders: Default::default(),
            width: w,
            height: h,
            view,
            aspect: root
                .attribute("preserveAspectRatio")
                .unwrap_or("xMidYMid meet")
                .into(),
            nodes: Vec::new(),
            ids: HashMap::new(),
            addresses: HashMap::new(),
            preset_info: info.into(),
        };
        scene.read(root, None, &presets, None, 0)?;
        scene.link()?;
        scene.address(0, "@".into());
        scene.shaders = crate::program::Library::load(&doc, files, &scene)?;
        if !scene.shaders.nodes.is_empty() {
            for i in (0..scene.nodes.len()).rev() {
                let n = &scene.nodes[i];
                let mut bounds = n.paint_bounds;
                for &j in &n.painted {
                    let child = &scene.nodes[j];
                    bounds = bounds.union(child.matrix.transform_rect_bbox(child.paint_bounds));
                }
                let pad = scene
                    .shaders
                    .nodes
                    .get(&i)
                    .into_iter()
                    .flatten()
                    .map(|b| b.radius)
                    .sum::<f64>();
                scene.nodes[i].paint_bounds = bounds.inflate(pad, pad);
            }
        }
        Ok(scene)
    }
    fn read(
        &mut self,
        el: roxmltree::Node,
        parent: Option<usize>,
        presets: &HashMap<String, Preset>,
        brush: Option<&ActiveBrush>,
        depth: usize,
    ) -> Result<Option<usize>> {
        let tag = el.tag_name().name();
        if matches!(tag, "title" | "desc" | "metadata")
            || matches!(el.tag_name().namespace(), Some(NIB | crate::package::NS))
                && tag == "preset"
            || el.tag_name().namespace() == Some(crate::package::NS)
                && matches!(
                    tag,
                    "asset"
                        | "guide"
                        | "module"
                        | "program"
                        | "layout"
                        | "brushTexture"
                        | "material"
                        | "effect"
                        | "effectStack"
                )
        {
            return Ok(None);
        }
        if depth > 70 {
            return Err("图层或蒙版嵌套过深".into());
        }
        let (mut a, mut nib) = xml_attrs(el)?;
        if tag.ends_with("Gradient") && attr(&a, "spreadMethod", "pad") != "pad" {
            return Err("仅支持 pad 渐变".into());
        }
        if matches!(a.get("filter"),Some(s) if s!="none")
            || a.contains_key("href")
            || a.contains_key("class")
        {
            return Err("不支持外部引用、CSS 类或 SVG 滤镜".into());
        }
        for k in [
            "marker-start",
            "marker-mid",
            "marker-end",
            "mix-blend-mode",
            "vector-effect",
            "paint-order",
        ] {
            if a.get(k)
                .is_some_and(|v| !matches!(v.as_str(), "none" | "normal"))
            {
                return Err(format!("尚不支持绘图属性 {k}"));
            }
        }
        let generator = el.has_tag_name((crate::package::NS, "paintLayer"));
        let adjustment = el.has_tag_name((crate::package::NS, "adjustmentLayer"));
        let path = shape(if generator { "rect" } else { tag }, &a)?;
        if !generator && !adjustment && el.tag_name().namespace() != Some(SVG)
            || !adjustment
                && path.is_none()
                && !matches!(
                    tag,
                    "g" | "defs"
                        | "clipPath"
                        | "mask"
                        | "linearGradient"
                        | "radialGradient"
                        | "stop"
                        | "svg"
                )
            || tag == "svg" && parent.is_some()
        {
            return Err(format!("不支持的元素 {tag}"));
        }
        let id = self.nodes.len();
        if let Some(name) = a.get("id") {
            if self.ids.insert(name.clone(), id).is_some()
                || (!name.starts_with("sys-") && presets.contains_key(name))
            {
                return Err(format!("重复标识 {name}"));
            }
        }
        let p = parent.map(|i| &self.nodes[i]);
        if adjustment
            && (!p.is_some_and(|n| matches!(n.tag.as_str(), "g" | "svg"))
                || !a.contains_key("id")
                || !nib.contains_key("effects")
                || ["brush", "texture", "material", "edgeBlur", "edgeProfile"]
                    .iter()
                    .any(|key| nib.contains_key(*key))
                || el.children().any(|c| {
                    c.is_element() && !matches!(c.tag_name().name(), "title" | "desc" | "metadata")
                }))
        {
            return Err("调整图层需要父组、稳定 id 和滤镜栈，只接受滤镜与覆盖属性".into());
        }
        let mut style = p.map(|n| n.style.clone()).unwrap_or_default();
        for &k in STYLE {
            if let Some(v) = a.get(k).filter(|s| s.as_str() != "inherit") {
                style.insert(k.into(), v.clone());
            }
        }
        let matrix = transform(a.get("transform"))?;
        let world = p.map_or(Affine::IDENTITY, |n| n.world) * matrix;
        let in_defs = p.is_some_and(|n| n.in_defs || n.tag == "defs");
        let role = a
            .get("data-paint-role")
            .cloned()
            .unwrap_or_else(|| p.map(|n| n.role.clone()).unwrap_or_else(|| "color".into()));
        for k in [
            "clipTo",
            "alphaTo",
            "edgeProfile",
            "material",
            "texture",
            "effects",
        ] {
            if let Some(v) = nib.remove(k) {
                a.insert(format!("nib:{k}"), v);
            }
        }
        let mut blur = nib.remove("edgeBlur");
        let explicit = nib.remove("brush");
        let brush = if matches!(tag, "defs" | "mask" | "clipPath") {
            None
        } else {
            brush
        };
        let requested = explicit
            .as_deref()
            .or(brush.map(|b| b.name.as_str()))
            .or_else(|| {
                nib.keys()
                    .any(|k| k != "seed" && PEN.contains(&k.as_str()))
                    .then_some("sys-pen")
            });
        let mut inherited = None;
        let mut pen = None;
        let mut brush_name = explicit.clone();
        if let Some(name) = requested {
            let def = presets
                .get(name)
                .ok_or_else(|| format!("未知笔刷 {name}"))?;
            for k in nib.keys() {
                if def.kind == "shape" || !PEN.contains(&k.as_str()) {
                    return Err(format!("不支持笔刷参数 {k}"));
                }
            }
            brush::validate(&nib)?;
            let mut overrides = brush
                .filter(|b| b.kind == def.kind)
                .map(|b| b.overrides.clone())
                .unwrap_or_default();
            overrides.extend(nib.clone());
            if let Some(path) = &path {
                let stroke = def.kind == "stroke";
                let d = attr(&a, "d", "");
                let usable = if stroke {
                    tag == "path"
                        && attr(&style, "stroke", "none") != "none"
                        && !d.contains(['z', 'Z'])
                } else {
                    tag != "line" && attr(&style, "fill", "black") != "none"
                };
                if !usable && (explicit.is_some() || !nib.is_empty() && stroke) {
                    return Err(format!("图形不适用笔刷 {name}"));
                }
                if usable {
                    brush_name = Some(name.to_string());
                    let mut params = def.params.clone();
                    params.extend(overrides);
                    if stroke {
                        let label = a.get("id").ok_or("中心线笔需要稳定的 id")?;
                        if d.matches(['M', 'm']).count() != 1 {
                            return Err(format!("{label} 需要单段开放子路径"));
                        }
                        if d.contains(['a', 'A']) {
                            return Err("中心线笔不支持弧线命令".into());
                        }
                        pen = Some(brush::prepare(
                            label,
                            path,
                            number(attr(&style, "stroke-width", "1"))?,
                            &params,
                        )?);
                    }
                    if blur.is_none() {
                        blur = params.get("edgeBlur").cloned();
                    }
                }
            } else if matches!(tag, "g" | "svg") {
                inherited = Some(ActiveBrush {
                    name: name.into(),
                    kind: def.kind.clone(),
                    overrides,
                });
            } else {
                return Err("该元素不能使用笔刷".into());
            }
        } else if !nib.is_empty() {
            return Err("笔刷参数缺少有效笔刷".into());
        }
        let mut blur = number(blur.as_deref().unwrap_or("0"))?;
        if !(0.0..=64.).contains(&blur) {
            return Err("edgeBlur 范围为 0–64".into());
        }
        let mut profile = Vec::new();
        if let Some(value) = a.get("nib:edgeProfile") {
            if tag != "path"
                || pen.is_some()
                || attr(&style, "fill", "black") == "none"
                || attr(&style, "stroke", "none") != "none"
            {
                return Err("edgeProfile 需要无描边的闭合填色路径".into());
            }
            (profile, blur) = outline_profile(path.as_ref().unwrap(), value)?;
        }
        let bounds = path.as_ref().map(Shape::bounding_box).unwrap_or_default();
        let pad = if let Some(pen) = &pen {
            pen.extent
        } else if let Some(path) = path
            .as_ref()
            .filter(|_| attr(&style, "stroke", "none") != "none")
        {
            let width = number(attr(&style, "stroke-width", "1"))?.max(0.);
            // Smooth primitives and rectangular corners fit within the usual cap
            // padding. Only joined path segments can produce a longer miter.
            let limit = number(attr(&style, "stroke-miterlimit", "4")).unwrap_or(4.);
            let long_join = limit > 4.
                && matches!(tag, "path" | "polygon" | "polyline")
                && !matches!(attr(&style, "stroke-linejoin", "miter"), "round" | "bevel")
                && path.elements().windows(2).any(|pair| {
                    pair.iter()
                        .all(|el| !matches!(el, kurbo::PathEl::MoveTo(_)))
                });
            width * if long_join { limit * 0.5 } else { 2. }
        } else {
            0.
        };
        let paint_bounds = bounds.inflate(pad + blur * 4., pad + blur * 4.);
        let label = a
            .get("aria-label")
            .cloned()
            .or_else(|| {
                el.attribute(("http://www.inkscape.org/namespaces/inkscape", "label"))
                    .map(str::to_owned)
            })
            .or_else(|| {
                el.children()
                    .find(|e| e.has_tag_name((SVG, "title")))
                    .and_then(|e| e.text())
                    .map(|s| s.trim().to_owned())
            });
        self.nodes.push(Node {
            tag: tag.into(),
            attrs: a,
            style,
            path,
            brush: pen,
            matrix,
            world,
            parent,
            children: vec![],
            painted: vec![],
            bounds,
            paint_bounds,
            blur,
            profile,
            clip: None,
            mask: None,
            alpha_to: None,
            clip_to: None,
            role,
            address: String::new(),
            in_defs,
            brush_name,
            label,
        });
        for e in el.children().filter(|c| c.is_element()) {
            if let Some(child) = self.read(e, Some(id), presets, inherited.as_ref(), depth + 1)? {
                if self.nodes[child].path.is_some()
                    || matches!(self.nodes[child].tag.as_str(), "g" | "adjustmentLayer")
                {
                    self.nodes[id].painted.push(child);
                }
                self.nodes[id].children.push(child);
            }
        }
        if adjustment {
            // Adjustment coverage is defined in document space, including when all lower layers are transparent.
            let bounds = if world.determinant() == 0. {
                Rect::ZERO
            } else {
                world.inverse().transform_rect_bbox(self.view)
            };
            self.nodes[id].bounds = bounds;
            self.nodes[id].paint_bounds = bounds;
        } else if self.nodes[id].path.is_none() {
            let mut bounds = None;
            let mut pigment = None;
            for &j in &self.nodes[id].painted {
                let n = &self.nodes[j];
                let b = n.matrix.transform_rect_bbox(n.bounds);
                let p = n.matrix.transform_rect_bbox(n.paint_bounds);
                if n.tag != "adjustmentLayer" {
                    bounds = Some(bounds.map_or(b, |v: Rect| v.union(b)));
                }
                pigment = Some(pigment.map_or(p, |v: Rect| v.union(p)));
            }
            self.nodes[id].bounds = bounds.unwrap_or_default();
            self.nodes[id].paint_bounds = pigment.unwrap_or_default().inflate(blur * 4., blur * 4.);
        }
        Ok(Some(id))
    }
    fn address(&mut self, i: usize, key: String) {
        self.nodes[i].address = key.clone();
        self.addresses.insert(key.clone(), i);
        for (j, c) in self.nodes[i].painted.clone().into_iter().enumerate() {
            self.address(c, format!("{key}/{j}"))
        }
    }
    pub fn url(&self, s: &str) -> Result<usize> {
        s.strip_prefix("url(")
            .and_then(|s| s.strip_suffix(')'))
            .and_then(|s| s.trim().trim_matches(['\'', '"']).strip_prefix('#'))
            .and_then(|id| self.ids.get(id))
            .copied()
            .ok_or_else(|| format!("找不到本地资源 {s}"))
    }
    fn link(&mut self) -> Result<()> {
        for i in 0..self.nodes.len() {
            for (key, tag) in [("clip-path", "clipPath"), ("mask", "mask")] {
                if let Some(s) = self.nodes[i]
                    .attrs
                    .get(key)
                    .filter(|s| s.as_str() != "none")
                {
                    let j = self.url(s)?;
                    if self.nodes[j].tag != tag {
                        return Err(format!("无效 {tag} 引用"));
                    }
                    if key == "mask" {
                        self.nodes[i].mask = Some(j)
                    } else {
                        self.nodes[i].clip = Some(j)
                    }
                }
            }
            for key in ["nib:clipTo", "nib:alphaTo"] {
                if let Some(s) = self.nodes[i].attrs.get(key) {
                    let j = s
                        .strip_prefix('#')
                        .and_then(|s| self.ids.get(s))
                        .copied()
                        .ok_or_else(|| format!("无效底色引用 {s}"))?;
                    let n = &self.nodes[j];
                    if j == i
                        || n.in_defs
                        || self.nodes[i].in_defs
                        || self.nodes[i].world.determinant() == 0.
                    {
                        return Err("无效底色引用或变换".into());
                    }
                    if key == "nib:clipTo" {
                        if n.path.is_none()
                            || n.brush.is_some()
                            || n.tag == "line"
                            || n.s("fill", "black") == "none"
                        {
                            return Err("clipTo 需要填色形状".into());
                        }
                        self.nodes[i].clip_to = Some(j)
                    } else {
                        if n.path.is_none() && n.tag != "g" {
                            return Err("alphaTo 需要绘画对象或组".into());
                        }
                        self.nodes[i].alpha_to = Some(j)
                    }
                }
            }
            for k in ["fill", "stroke"] {
                let s = self.nodes[i].s(k, "none");
                if s.starts_with("url(") {
                    let target = &self.nodes[self.url(s)?];
                    if !matches!(target.tag.as_str(), "linearGradient" | "radialGradient") {
                        return Err("无效的渐变引用".into());
                    }
                }
            }
        }
        fn walk(
            scene: &Scene,
            i: usize,
            seen: &mut HashSet<usize>,
            active: &mut HashSet<usize>,
        ) -> Result<()> {
            if seen.contains(&i) {
                return Ok(());
            }
            if active.len() > 70 || !active.insert(i) {
                return Err("底色或蒙版循环引用".into());
            }
            let n = &scene.nodes[i];
            for j in n.painted.iter().copied().chain(n.mask).chain(n.alpha_to) {
                walk(scene, j, seen, active)?
            }
            active.remove(&i);
            seen.insert(i);
            Ok(())
        }
        walk(self, 0, &mut HashSet::new(), &mut HashSet::new())
    }
    pub fn fit(&self) -> Affine {
        let (sx, sy) = (
            self.width / self.view.width(),
            self.height / self.view.height(),
        );
        let (x, y) = if self.aspect == "none" {
            (sx, sy)
        } else {
            let k = if self.aspect.contains("slice") {
                sx.max(sy)
            } else {
                sx.min(sy)
            };
            (k, k)
        };
        let align = |axis: &str| {
            if self.aspect.contains(&format!("{axis}Min")) {
                0.
            } else if self.aspect.contains(&format!("{axis}Max")) {
                1.
            } else {
                0.5
            }
        };
        Affine::translate((
            (self.width - self.view.width() * x) * align("x"),
            (self.height - self.view.height() * y) * align("Y"),
        )) * Affine::scale_non_uniform(x, y)
            * Affine::translate(-Point::new(self.view.x0, self.view.y0).to_vec2())
    }
}
