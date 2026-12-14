use crate::geometry::*;
use crate::plan::*;
use crate::playback::{Frame, Reveal};
use crate::render_pacer::{immediate, RenderPacer};
use crate::scene::{CoverageKind, Node};
use crate::{Scene, ViewState};
use kurbo::{Affine, BezPath, Cap, Join, PathEl, Rect, Shape, Stroke, StrokeOpts};
use std::collections::{HashMap, HashSet};

pub(crate) fn rgba(value: &str) -> Result<[f32; 4]> {
    value
        .parse::<csscolorparser::Color>()
        .map(|v| v.to_array().map(|n| n as f32))
        .map_err(|_| format!("无效颜色 {value}"))
}
fn shift(x: f64, y: f64) -> Affine {
    Affine::translate((x, y))
}

#[cfg(test)]
mod path_batch_tests {
    use super::*;

    #[test]
    fn batched_strokes_match_kurbo_outline_elements() {
        let mut path = BezPath::new();
        for i in 0..140 {
            let x = i as f64 * 0.77;
            path.move_to((x, 1.));
            path.quad_to((x + 1., -3.), (x + 5., 2.));
            path.curve_to((x - 2., 9.), (x + 3., 1.), (x, 8.));
            path.line_to((x - 1., 3.));
            if i % 2 == 0 {
                path.close_path();
            }
        }
        for (cap, join) in [
            (Cap::Butt, Join::Miter),
            (Cap::Round, Join::Round),
            (Cap::Square, Join::Bevel),
        ] {
            let solid = Stroke::new(0.75).with_caps(cap).with_join(join);
            for style in [solid.clone(), solid.with_dashes(0.3, [1.7, 1.2, 0.3, 0.9])] {
                let expected = kurbo::stroke(&path, &style, &StrokeOpts::default(), 0.02);
                let actual = immediate(stroke_paced(
                    &path,
                    &style,
                    0.02,
                    &mut RenderPacer::immediate(),
                ))
                .unwrap();
                assert_eq!(actual.elements(), expected.elements());
            }
        }
    }
}

// A MoveTo finishes the preceding stroke, including its caps. Keep each
// uninterrupted contour inside one kurbo call to preserve joins and closed seams.
async fn stroke_paced(
    path: &BezPath,
    style: &Stroke,
    tolerance: f64,
    pacer: &mut RenderPacer,
) -> Result<BezPath> {
    let input = path.elements().iter().copied();
    if style.dash_pattern.is_empty() {
        if path.elements().len() <= 256 {
            return Ok(kurbo::stroke(
                input,
                style,
                &StrokeOpts::default(),
                tolerance,
            ));
        }
        stroke_contours(input, style, tolerance, pacer).await
    } else {
        // One dash iterator owns the phase and the wraparound at ClosePath.
        let input = kurbo::dash(input, style.dash_offset, &style.dash_pattern);
        let mut solid = style.clone();
        solid.dash_pattern.clear();
        stroke_contours(input, &solid, tolerance, pacer).await
    }
}

async fn stroke_contours(
    input: impl Iterator<Item = PathEl>,
    style: &Stroke,
    tolerance: f64,
    pacer: &mut RenderPacer,
) -> Result<BezPath> {
    let opts = StrokeOpts::default();
    let mut batch = Vec::new();
    let mut outline = Vec::new();
    for (i, el) in input.enumerate() {
        if i % 128 == 0 {
            pacer.checkpoint().await?;
        }
        if batch.len() >= 256 && matches!(el, PathEl::MoveTo(_)) {
            outline.extend(kurbo::stroke(batch.drain(..), style, &opts, tolerance));
            pacer.checkpoint().await?;
        }
        batch.push(el);
    }
    let last = kurbo::stroke(batch, style, &opts, tolerance);
    if outline.is_empty() {
        return Ok(last);
    }
    outline.extend(last);
    Ok(BezPath::from_vec(outline))
}
#[derive(Clone, Copy)]
enum Dependency {
    View,
    Backdrop,
    Named(usize),
}
pub(crate) struct Layers {
    hidden: HashSet<usize>,
    shown: HashSet<usize>,
    order: HashMap<usize, Vec<usize>>,
    pub bypass: HashSet<String>,
    pub explicit_hidden: HashSet<usize>,
    explicit_visible: HashSet<usize>,
}
impl Layers {
    pub fn visible(&self, i: usize, n: &Node) -> bool {
        self.shown.contains(&i) || n.visible() && !self.hidden.contains(&i)
    }
    pub fn children<'a>(&'a self, i: usize, n: &'a Node) -> &'a [usize] {
        self.order.get(&i).unwrap_or(&n.painted)
    }
}
struct Painter<'a> {
    pacer: &'a mut RenderPacer,
    scene: &'a Scene,
    plan: Plan,
    layers: &'a Layers,
    frame: Option<Frame<'a>>,
    solids: HashMap<String, usize>,
    simple: bool,
    bypass: HashSet<String>,
    dependency: Dependency,
    input_cache: HashMap<(usize, [u64; 6], u32, u32), usize>,
    reading: HashSet<usize>,
    guide: Option<String>,
}
impl Scene {
    fn resolve_view_node(&self, name: &str) -> Result<usize> {
        self.addresses
            .get(name)
            .or_else(|| self.ids.get(name))
            .copied()
            .ok_or_else(|| format!("找不到绘画对象 {name}"))
    }
    fn view_order(&self, state: &ViewState) -> Result<HashMap<usize, Vec<usize>>> {
        let mut order = HashMap::new();
        for (key, list) in &state.order {
            let parent = self.resolve_view_node(key)?;
            let ids = list
                .iter()
                .map(|s| self.resolve_view_node(s))
                .collect::<Result<Vec<_>>>()?;
            let painted = &self.nodes[parent].painted;
            if ids.len() != painted.len()
                || ids.iter().copied().collect::<HashSet<_>>() != painted.iter().copied().collect()
            {
                return Err("无效图层顺序".into());
            }
            order.insert(parent, ids);
        }
        Ok(order)
    }
    pub fn plan(
        &self,
        width: u32,
        height: u32,
        viewport: Affine,
        state: &ViewState,
    ) -> Result<Plan> {
        immediate(self.plan_paced(
            width,
            height,
            viewport,
            state,
            &mut RenderPacer::immediate(),
        ))
    }
    pub(crate) async fn plan_paced(
        &self,
        width: u32,
        height: u32,
        viewport: Affine,
        state: &ViewState,
        pacer: &mut RenderPacer,
    ) -> Result<Plan> {
        let layers = self.resolve_layers(state)?;
        self.plan_view(width, height, viewport, state, &layers, None, pacer)
            .await
    }
    pub(crate) async fn plan_view(
        &self,
        width: u32,
        height: u32,
        viewport: Affine,
        state: &ViewState,
        layers: &Layers,
        frame: Option<Frame<'_>>,
        pacer: &mut RenderPacer,
    ) -> Result<Plan> {
        let order = &layers.order;
        let padding = if order.is_empty() {
            self.shaders.halo
        } else {
            self.shaders.halo_for_order(self, order)?
        };
        let halo = (padding * max_scale(viewport)).ceil() as u32;
        if halo > 1024 {
            return Err("效果取样余量超过 1024 像素".into());
        }
        if halo == 0 {
            return self
                .plan_window(width, height, viewport, state, layers, frame, pacer)
                .await;
        }
        let mut plan = self
            .plan_window(
                width + 2 * halo,
                height + 2 * halo,
                shift(halo as f64, halo as f64) * viewport,
                state,
                layers,
                frame,
                pacer,
            )
            .await?;
        let out = plan.surface(width, height);
        plan.stamp(
            out,
            0,
            shift(-(halo as f64), -(halo as f64)),
            1.,
            Blend::Copy,
            &[],
        );
        plan.layers.swap(0, out);
        let swap = |id: usize| {
            if id == 0 {
                out
            } else if id == out {
                0
            } else {
                id
            }
        };
        for step in &mut plan.steps {
            step.target = swap(step.target);
            step.source = step.source.map(swap);
            step.second = step.second.map(swap);
            step.inputs = step.inputs.map(|id| id.map(swap));
        }
        plan.layers[0].last = usize::MAX;
        Ok(plan)
    }
    pub(crate) fn resolve_layers(&self, state: &ViewState) -> Result<Layers> {
        let order = self.view_order(state)?;
        let resolve = |s: &String| self.resolve_view_node(s);
        if state.enable.iter().any(|k| state.bypass.contains(k)) {
            return Err("同一 Shader 使用处不能同时启用和旁路".into());
        }
        for address in state.bypass.iter().chain(&state.enable) {
            if !self.shaders.bindings().any(|b| &b.address == address) {
                return Err(format!("找不到 Shader 使用处 {address}"));
            }
        }
        let mut p = Layers {
            hidden: state.hidden.iter().map(resolve).collect::<Result<_>>()?,
            shown: state.visible.iter().map(resolve).collect::<Result<_>>()?,
            order,
            bypass: state
                .bypass
                .iter()
                .cloned()
                .chain(
                    self.shaders
                        .bindings()
                        .filter(|b| !b.enabled && !state.enable.contains(&b.address))
                        .map(|b| b.address.clone()),
                )
                .collect(),
            explicit_hidden: state
                .dependency_hidden
                .iter()
                .map(resolve)
                .collect::<Result<_>>()?,
            explicit_visible: state
                .dependency_visible
                .iter()
                .map(resolve)
                .collect::<Result<_>>()?,
        };
        if let Some(address) = &state.thumbnail {
            let mut node = resolve(address)?;
            loop {
                p.hidden.remove(&node);
                p.shown.insert(node);
                let Some(parent) = self.nodes[node].parent else {
                    break;
                };
                let siblings = p.order.get(&parent).unwrap_or(&self.nodes[parent].painted);
                let mut keep_lower = self.nodes[node].tag == "adjustmentLayer";
                for sibling in siblings {
                    if *sibling == node {
                        keep_lower = false;
                    }
                    if keep_lower {
                        continue;
                    }
                    if *sibling != node {
                        p.shown.remove(sibling);
                        p.hidden.insert(*sibling);
                    }
                }
                node = parent;
            }
        }
        Ok(p)
    }
    async fn plan_window(
        &self,
        width: u32,
        height: u32,
        viewport: Affine,
        state: &ViewState,
        layers: &Layers,
        frame: Option<Frame<'_>>,
        pacer: &mut RenderPacer,
    ) -> Result<Plan> {
        if width == 0 || height == 0 {
            return Err("绘制窗口为空".into());
        }
        let mut p = Painter {
            pacer,
            scene: self,
            plan: Plan::new(width, height),
            layers,
            frame,
            solids: HashMap::new(),
            simple: state.thumbnail.is_some() && self.shaders.nodes.is_empty(),
            bypass: layers.bypass.clone(),
            guide: state.guide.clone(),
            dependency: Dependency::View,
            input_cache: HashMap::new(),
            reading: HashSet::new(),
        };
        let doc = Rect::new(0., 0., self.width, self.height);
        let clip = p
            .plan
            .path(&doc.to_path(0.01), viewport, false, p.plan.layers[0].rect())?;
        if let Some(coverage) = &state.coverage {
            let owner = self.resolve_view_node(&coverage.owner)?;
            let n = &self.nodes[owner];
            let resource = match coverage.kind {
                CoverageKind::ClipPath => n.clip,
                CoverageKind::Mask => n.mask,
                CoverageKind::ClipTo => n.clip_to,
                CoverageKind::AlphaTo => n.alpha_to,
            };
            resource.ok_or("找不到图层的裁切或蒙版")?;
            p.flood(0, "black", &[clip])?;
            p.composite(
                owner,
                0,
                viewport * self.fit() * n.world,
                &[clip],
                true,
                0,
                Some(coverage.kind),
            )
            .await?;
        } else if let Some(address) = &state.delta {
            if !self.shaders.bindings().any(|b| &b.address == address) {
                return Err(format!("未知使用处 {address}"));
            }
            let before = p.plan.surface(width, height);
            let after = p.plan.surface(width, height);
            p.bypass.remove(address);
            Box::pin(p.node(0, after, viewport * self.fit(), &[clip], false, 0)).await?;
            p.bypass.insert(address.clone());
            p.input_cache.clear();
            Box::pin(p.node(0, before, viewport * self.fit(), &[clip], false, 0)).await?;
            let mut d = Draw::new(11, p.plan.layers[0].rect());
            d.source = Some(before);
            d.second = Some(after);
            d.blend = Blend::Copy;
            p.plan.draw(0, d, &[]);
        } else {
            Box::pin(p.node(0, 0, viewport * self.fit(), &[clip], false, 0)).await?;
        }
        if p.plan.words.len() > 1 << 24 {
            return Err("绘制窗口几何数据超出单批上限".into());
        }
        if state.alpha {
            let r = p.plan.layers[0].rect();
            let src = p.plan.surface(width, height);
            p.plan.stamp(src, 0, Affine::IDENTITY, 1., Blend::Copy, &[]);
            let mut d = Draw::new(10, r);
            d.source = Some(src);
            d.blend = Blend::Copy;
            p.plan.draw(0, d, &[]);
        }
        p.plan.layers[0].last = usize::MAX;
        Ok(p.plan)
    }
}
impl Painter<'_> {
    fn playing(&self, intrinsic: bool) -> bool {
        !intrinsic && matches!(self.dependency, Dependency::View) && self.frame.is_some()
    }
    fn reveal(&self, i: usize, intrinsic: bool) -> Option<&Reveal> {
        if self.playing(intrinsic) {
            self.frame.as_ref()?.reveal(i)
        } else {
            None
        }
    }
    fn bindings(&self, i: usize) -> Vec<crate::program::Binding> {
        self.scene
            .shaders
            .nodes
            .get(&i)
            .into_iter()
            .flatten()
            .filter(|b| !self.bypass.contains(&b.address))
            .cloned()
            .collect()
    }
    async fn input_image(
        &mut self,
        id: usize,
        world_to_surface: Affine,
        w: u32,
        h: u32,
        depth: usize,
    ) -> Result<usize> {
        let key = (id, world_to_surface.as_coeffs().map(f64::to_bits), w, h);
        if let Some(&image) = self.input_cache.get(&key) {
            return Ok(image);
        }
        if !self.reading.insert(id) {
            return Err(format!(
                "具名图像输入存在循环：{}",
                self.scene.nodes[id].address
            ));
        }
        let target = self.plan.surface(w, h);
        let parent_world = self.scene.nodes[id]
            .parent
            .map(|p| self.scene.nodes[p].world)
            .unwrap_or(Affine::IDENTITY);
        let canvas = Rect::new(0., 0., self.scene.width, self.scene.height);
        let clip = self.plan.path(
            &canvas.to_path(0.01),
            world_to_surface * self.scene.fit().inverse(),
            false,
            self.plan.layers[target].rect(),
        )?;
        let previous = self.dependency;
        self.dependency = Dependency::Named(id);
        let rendered = Box::pin(self.node(
            id,
            target,
            world_to_surface * parent_world,
            &[clip],
            false,
            depth + 1,
        ))
        .await;
        self.dependency = previous;
        self.reading.remove(&id);
        rendered?;
        self.input_cache.insert(key, target);
        Ok(target)
    }
    async fn shader_pass(
        &mut self,
        src: usize,
        sample: usize,
        m: Affine,
        b: &crate::program::Binding,
        kind: u32,
        depth: usize,
    ) -> Result<usize> {
        if let Some(sigma) = b.blur {
            if sigma > 0. {
                return Ok(self.plan.gaussian(src, sigma * max_scale(m)));
            }
            return Ok(src);
        }
        let r = self.plan.layers[src].rect();
        let dst = self.plan.surface(r.width() as u32, r.height() as u32);
        let mut d = Draw::new(9, r);
        d.source = Some(src);
        d.second = Some(sample);
        if !b.inputs.is_empty() {
            let owner_world = self.scene.nodes[self.scene.ids[&b.owner]].world;
            let world_to_surface = m * owner_world.inverse();
            for (slot, input) in b.inputs.iter().enumerate() {
                if let Some(source) = &input.source {
                    d.inputs[slot] = Some(
                        self.input_image(
                            self.scene.ids[source],
                            world_to_surface,
                            r.width() as u32,
                            r.height() as u32,
                            depth,
                        )
                        .await?,
                    );
                }
            }
        }
        d.blend = Blend::Copy;
        let [a, x, c, y, _, _] = m.as_coeffs();
        d.src_rect = Rect::new(a, x, c, y);
        d.transform = m.inverse();
        d.custom = [
            self.plan.parameters(b) as f32,
            b.radius as f32,
            if self.guide.as_ref() == Some(&b.address) {
                4.0
            } else {
                kind as f32
            },
            0.,
        ];
        d.shader = Some(b.shader.clone());
        self.plan.draw(dst, d, &[]);
        Ok(dst)
    }
    fn flood(&mut self, target: usize, color: &str, clips: &[Geometry]) -> Result<()> {
        let mut d = Draw::new(PAINT, self.plan.layers[target].rect());
        d.paint = self.solid(color)?;
        self.plan.draw(target, d, clips);
        Ok(())
    }
    fn solid(&mut self, s: &str) -> Result<usize> {
        if let Some(&pos) = self.solids.get(s) {
            return Ok(pos);
        }
        let c = rgba(s)?;
        let at = self.plan.push(&[0., c[0], c[1], c[2], c[3]]);
        self.solids.insert(s.into(), at);
        Ok(at)
    }
    fn pigment(&mut self, n: &Node, mode: &str, m: Affine) -> Result<(usize, Affine)> {
        let value = n.paint_value(mode);
        if !value.starts_with("url(") {
            return Ok((self.solid(value)?, m.inverse()));
        }
        let g = &self.scene.nodes[self.scene.url(value)?];
        let object = g.a("gradientUnits", "objectBoundingBox") != "userSpaceOnUse";
        let (vw, gm) = if object {
            (
                Rect::new(0., 0., 1., 1.),
                shift(n.bounds.x0, n.bounds.y0)
                    * Affine::scale_non_uniform(n.bounds.width(), n.bounds.height()),
            )
        } else {
            (self.scene.view, Affine::IDENTITY)
        };
        let inv = (m * gm * transform(g.attrs.get("gradientTransform"))?).inverse();
        if !inv.is_finite() {
            return Ok((self.solid("transparent")?, Affine::IDENTITY));
        }
        let x = |s| coord(s, vw.width(), vw.x0);
        let y = |s| coord(s, vw.height(), vw.y0);
        let r = |s| {
            coord(
                s,
                vw.width().hypot(vw.height()) / std::f64::consts::SQRT_2,
                0.,
            )
        };
        let radial = g.tag == "radialGradient";
        let pos = if radial {
            let cx = g.a("cx", "50%");
            let cy = g.a("cy", "50%");
            [
                x(g.a("fx", cx))?,
                y(g.a("fy", cy))?,
                x(cx)?,
                y(cy)?,
                r(g.a("fr", "0"))?,
                r(g.a("r", "50%"))?,
            ]
        } else {
            [
                x(g.a("x1", "0%"))?,
                y(g.a("y1", "0%"))?,
                x(g.a("x2", "100%"))?,
                y(g.a("y2", "0%"))?,
                0.,
                0.,
            ]
        };
        let first = self.plan.words.len();
        let mut last = 0.0f64;
        for &child in &g.children {
            let stop = &self.scene.nodes[child];
            if stop.tag != "stop" {
                continue;
            }
            last = last.max(coord(stop.a("offset", "0"), 1., 0.)?.clamp(0., 1.));
            let mut c = rgba(stop.a("stop-color", "black"))?;
            c[3] *= opacity(stop.a("stop-opacity", "1"))? as f32;
            self.plan.words.push(last as f32);
            self.plan.words.extend(c);
        }
        let count = (self.plan.words.len() - first) / 5;
        let at = self.plan.push(&[if radial { 2. } else { 1. }]);
        self.plan.words.extend(pos.map(|v| v as f32));
        self.plan.words.extend([first as f32, count as f32]);
        Ok((at, inv))
    }
    async fn primitive(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        simplified: bool,
        intrinsic: bool,
    ) -> Result<()> {
        let n = &self.scene.nodes[i];
        let bindings = self.bindings(i);
        let mat = bindings.iter().find(|b| b.slot == "material");
        if n.tag == "paintLayer" && mat.is_none() {
            return Ok(());
        }
        let path = n.path.as_ref().unwrap();
        let window = self.plan.layers[target].rect();
        for mode in ["fill", "stroke"] {
            if mode == "stroke"
                && matches!(
                    self.reveal(i, intrinsic),
                    Some(Reveal::Filled | Reveal::Fill(_))
                )
            {
                continue;
            }
            if n.s(mode, if mode == "fill" { "black" } else { "none" }) == "none" {
                continue;
            }
            let alpha = opacity(n.s(
                if mode == "fill" {
                    "fill-opacity"
                } else {
                    "stroke-opacity"
                },
                "1",
            ))?;
            let (paint, inv) = self.pigment(n, mode, m)?;
            let geometry = if mode == "fill" {
                self.plan
                    .path_paced(
                        path,
                        m,
                        n.s("fill-rule", "nonzero") == "evenodd",
                        window,
                        self.pacer,
                    )
                    .await?
            } else if let Some(brush) = n.brush.as_ref().filter(|_| !simplified) {
                let until = match self.reveal(i, intrinsic) {
                    Some(Reveal::Pen(s)) => Some(*s),
                    _ => None,
                };
                self.plan
                    .brush(
                        target,
                        brush,
                        until,
                        bindings.iter().find(|b| b.slot == "texture"),
                        m,
                        paint,
                        inv,
                        alpha,
                        clips,
                        self.pacer,
                    )
                    .await?;
                continue;
            } else {
                let width = number(n.s("stroke-width", "1"))?;
                if width <= 0. {
                    continue;
                }
                let cap = match n.s("stroke-linecap", "butt") {
                    "round" => Cap::Round,
                    "square" => Cap::Square,
                    _ => Cap::Butt,
                };
                let join = match n.s("stroke-linejoin", "miter") {
                    "bevel" => Join::Bevel,
                    "round" => Join::Round,
                    _ => Join::Miter,
                };
                let mut stroke = Stroke::new(width)
                    .with_join(join)
                    .with_caps(cap)
                    .with_miter_limit(number(n.s("stroke-miterlimit", "4"))?);
                if let Some((offset, pattern)) = n.dashes()? {
                    stroke = stroke.with_dashes(offset, &pattern);
                }
                let stroke_path = match self.reveal(i, intrinsic) {
                    Some(Reveal::Stroke(path)) => Some(path.clone()),
                    _ => None,
                };
                let path = stroke_path.as_ref().unwrap_or(path);
                let outline =
                    stroke_paced(path, &stroke, 0.02 / max_scale(m).max(1e-8), self.pacer).await?;
                self.plan
                    .path_paced(&outline, m, false, window, self.pacer)
                    .await?
            };
            let mut draw = Draw::new(PAINT, geometry.bounds);
            if mode == "fill" {
                if let Some(b) = mat {
                    let [a, y, c, d, x, t] = m.inverse().as_coeffs().map(|v| v as f32);
                    draw.aux = [x, t, a, y];
                    draw.object_c = c;
                    draw.custom = [
                        self.plan.parameters(b) as f32,
                        0.,
                        if self.guide.as_ref() == Some(&b.address) {
                            5.0
                        } else {
                            0.0
                        },
                        d,
                    ];
                    draw.shader = Some(b.shader.clone());
                }
            }
            draw.shape = geometry.offset;
            draw.paint = paint;
            draw.alpha = alpha;
            draw.transform = inv;
            if let Some(Reveal::Fill(mask)) = self.reveal(i, intrinsic) {
                let mask = mask.clone();
                let mut cuts = clips.to_vec();
                cuts.push(self.plan.path(&mask, m, false, window)?);
                self.plan.draw(target, draw, &cuts);
            } else {
                self.plan.draw(target, draw, clips);
            }
        }
        Ok(())
    }
    async fn body(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
    ) -> Result<()> {
        let n = &self.scene.nodes[i];
        if n.path.is_some() {
            return self
                .primitive(i, target, m, clips, self.simple && !intrinsic, intrinsic)
                .await;
        }
        if !matches!(n.tag.as_str(), "g" | "svg") {
            return Ok(());
        }
        let children = if intrinsic {
            &n.painted
        } else {
            self.layers.children(i, n)
        }
        .to_vec();
        let isolate = children.iter().any(|&j| {
            self.scene.nodes[j].tag == "adjustmentLayer"
                && self.visible(j, intrinsic)
                && !self.bindings(j).is_empty()
        });
        let parent_target = target;
        let target = if isolate {
            let r = self.plan.layers[target].rect();
            self.plan.surface(r.width() as u32, r.height() as u32)
        } else {
            target
        };
        let parent_clips = clips;
        let clips = if isolate { &[][..] } else { clips };
        let paired_with = |j: usize, next: usize| {
            self.scene
                .shaders
                .nodes
                .get(&next)
                .into_iter()
                .flatten()
                .any(|b| b.source.as_deref().is_some_and(|s| self.scene.ids[s] == j))
        };
        let mut start = 0;
        let mut complete = children.len();
        let mut end = children.len();
        if self.playing(intrinsic) {
            let frame = self.frame.as_ref().unwrap();
            complete = frame.completed(&children);
            end = (complete + 1).min(end);
            // A legacy backdrop and its consumer must always share a target.
            if complete > 0
                && complete < children.len()
                && paired_with(children[complete - 1], children[complete])
            {
                complete -= 1;
            } else if end < children.len() && paired_with(children[end - 1], children[end]) {
                end += 1;
            }
            start = frame.restore(&mut self.plan, i, target, m, complete);
        }
        let mut index = start;
        while index < end {
            if index == complete && index > start {
                self.frame
                    .as_mut()
                    .unwrap()
                    .save(&mut self.plan, i, target, m, complete);
            }
            let j = children[index];
            index += 1;
            let paired = children
                .get(index)
                .copied()
                .filter(|&wall| paired_with(j, wall));
            if let Some(wall) = paired {
                // Isolate the source and refracting mask together. Transparent areas then
                // reveal unrelated lower siblings when the pair is composited normally.
                index += 1;
                let r = self.plan.layers[target].rect();
                let pair = self.plan.surface(r.width() as u32, r.height() as u32);
                Box::pin(self.node(j, pair, m, &[], intrinsic, depth + 1)).await?;
                Box::pin(self.node(wall, pair, m, &[], intrinsic, depth + 1)).await?;
                self.plan
                    .stamp(target, pair, Affine::IDENTITY, 1., Blend::Over, clips);
            } else {
                Box::pin(self.node(j, target, m, clips, intrinsic, depth + 1)).await?;
            }
        }
        if isolate {
            self.plan.stamp(
                parent_target,
                target,
                Affine::IDENTITY,
                1.,
                Blend::Over,
                parent_clips,
            );
        }
        Ok(())
    }
    async fn soft(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
        window: Rect,
    ) -> Result<()> {
        let n = &self.scene.nodes[i];
        let sigma = n.blur;
        let b = n.paint_bounds;
        let screen = m
            .transform_rect_bbox(b)
            .inflate(1., 1.)
            .intersect(window)
            .expand();
        if screen.is_zero_area() {
            return Ok(());
        }
        let inv = m.inverse();
        let [a, bb, c, d, _, _] = inv.as_coeffs();
        let scale = max_scale(m);
        let k = scale
            .max((scale * 3.).min(1.5 / sigma))
            .min(16. / sigma)
            .min(512. / (a.abs() + c.abs()).max(bb.abs() + d.abs()));
        let local = inv.transform_rect_bbox(screen);
        let margin = (4. * sigma * k).ceil() + 3.;
        let lx = ((local.x0 * k).floor() - margin).max((b.x0 * k).floor() - 2.);
        let ty = ((local.y0 * k).floor() - margin).max((b.y0 * k).floor() - 2.);
        let rx = ((local.x1 * k).ceil() + margin).min((b.x1 * k).ceil() + 2.);
        let by = ((local.y1 * k).ceil() + margin).min((b.y1 * k).ceil() + 2.);
        let (w, h) = ((rx - lx) as u32, (by - ty) as u32);
        if w == 0 || h == 0 {
            return Ok(());
        }
        if (w > 4096 || h > 4096 || w as u64 * h as u64 > 4_000_000)
            && (screen.width() > 1. || screen.height() > 1.)
        {
            let mut l = screen;
            let mut r = screen;
            if screen.width() >= screen.height() {
                l.x1 = (0.5 * (screen.x0 + screen.x1)).floor();
                r.x0 = l.x1
            } else {
                l.y1 = (0.5 * (screen.y0 + screen.y1)).floor();
                r.y0 = l.y1
            }
            Box::pin(self.soft(i, target, m, clips, intrinsic, depth, l)).await?;
            return Box::pin(self.soft(i, target, m, clips, intrinsic, depth, r)).await;
        }
        let local_m = shift(-lx, -ty) * Affine::scale(k);
        let src = self.plan.surface(w, h);
        self.body(i, src, local_m, &[], intrinsic, depth).await?;
        let soft = if n.profile.is_empty() {
            self.plan.gaussian(src, sigma * k)
        } else {
            let min = n
                .profile
                .iter()
                .map(|e| e[4].min(e[5]) as f64)
                .fold(f64::INFINITY, f64::min);
            if min >= sigma {
                self.plan.gaussian(src, sigma * k)
            } else {
                let out = self.plan.surface(w, h);
                let area = self.plan.layers[src].rect();
                self.plan
                    .stamp(out, src, Affine::IDENTITY, 1., Blend::Copy, &[]);
                let at = self.plan.words.len();
                for seg in &n.profile {
                    self.plan.words.extend(seg)
                }
                let mut lo = 0.;
                let mut hi = min.max(0.5 / k).min(sigma);
                let mut prev = src;
                loop {
                    let next = self.plan.gaussian(src, hi * k);
                    let mut draw = Draw::new(PROFILE, area);
                    draw.source = Some(prev);
                    draw.second = Some(next);
                    draw.blend = Blend::Copy;
                    draw.transform = local_m.inverse();
                    draw.custom = [
                        at as f32,
                        n.profile.len() as f32,
                        (4. * sigma + 2. / k) as f32,
                        0.,
                    ];
                    draw.aux = [w as f32, h as f32, lo as f32, hi as f32];
                    self.plan.draw(out, draw, &[]);
                    if hi >= sigma {
                        break;
                    }
                    prev = next;
                    lo = hi;
                    hi = (hi * 2.).min(sigma);
                }
                out
            }
        };
        let mut region = clips.to_vec();
        region.push(self.plan.rect(screen));
        self.plan.stamp(
            target,
            soft,
            m * local_m.inverse(),
            1.,
            Blend::Over,
            &region,
        );
        Ok(())
    }
    async fn base_source(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
    ) -> Result<()> {
        if (!self.simple || intrinsic) && self.scene.nodes[i].blur > 0. {
            let window = self.plan.layers[target].rect();
            Box::pin(self.soft(i, target, m, clips, intrinsic, depth, window)).await
        } else {
            self.body(i, target, m, clips, intrinsic, depth).await
        }
    }
    async fn source(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
    ) -> Result<()> {
        let passes = self
            .bindings(i)
            .into_iter()
            .filter(|b| {
                b.source.is_none()
                    && (b.slot.starts_with("effect:")
                        || b.slot == "material" && self.scene.nodes[i].path.is_none())
            })
            .collect::<Vec<_>>();
        if passes.is_empty() {
            return self
                .base_source(i, target, m, clips, intrinsic, depth)
                .await;
        }
        let r = self.plan.layers[target].rect();
        let mut src = self.plan.surface(r.width() as u32, r.height() as u32);
        self.base_source(i, src, m, &[], intrinsic, depth).await?;
        for b in passes {
            src = self
                .shader_pass(
                    src,
                    src,
                    m,
                    &b,
                    if b.slot == "material" { 1 } else { 2 },
                    depth,
                )
                .await?;
        }
        self.plan
            .stamp(target, src, Affine::IDENTITY, 1., Blend::Over, clips);
        Ok(())
    }
    async fn silhouette(&mut self, i: usize, target: usize, m: Affine) -> Result<()> {
        let n = &self.scene.nodes[i];
        if !n.visible() {
            return Ok(());
        }
        if n.clip.is_some() || n.mask.is_some() {
            return Err("裁切形状自身不能再引用蒙版或裁切".into());
        }
        let m = m * n.matrix;
        if let Some(path) = &n.path {
            let g = self
                .plan
                .path_paced(
                    path,
                    m,
                    n.s("clip-rule", "nonzero") == "evenodd",
                    self.plan.layers[target].rect(),
                    self.pacer,
                )
                .await?;
            let mut d = Draw::new(PAINT, g.bounds);
            d.shape = g.offset;
            d.paint = self.solid("white")?;
            self.plan.draw(target, d, &[]);
        } else if n.tag == "g" {
            for &j in &n.children {
                Box::pin(self.silhouette(j, target, m)).await?
            }
        }
        Ok(())
    }
    fn visible(&self, i: usize, intrinsic: bool) -> bool {
        let n = &self.scene.nodes[i];
        match self.dependency {
            Dependency::Backdrop => n.visible() && !self.layers.explicit_hidden.contains(&i),
            Dependency::Named(root) => {
                root == i
                    || (!self.layers.explicit_hidden.contains(&i)
                        && (n.layer_visible() || self.layers.explicit_visible.contains(&i)))
            }
            Dependency::View if intrinsic => n.visible(),
            Dependency::View => self.layers.visible(i, n),
        }
    }
    async fn adjust(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        intrinsic: bool,
        depth: usize,
    ) -> Result<()> {
        let n = &self.scene.nodes[i];
        let opacity = opacity(n.a("opacity", "1"))? * self.adjustment_progress(i, intrinsic);
        if opacity == 0. || m.determinant() == 0. {
            return Ok(());
        }
        let mut result = target;
        for b in self.bindings(i) {
            result = self.shader_pass(result, result, m, &b, 2, depth).await?;
        }
        if result == target {
            return Ok(());
        }
        if opacity == 1.
            && n.mask.is_none()
            && n.clip.is_none()
            && n.clip_to.is_none()
            && n.alpha_to.is_none()
        {
            self.plan
                .stamp(target, result, Affine::IDENTITY, 1., Blend::Copy, &[]);
        } else {
            let r = self.plan.layers[target].rect();
            let coverage = self.plan.surface(r.width() as u32, r.height() as u32);
            self.composite(i, coverage, m, &[], intrinsic, depth, None)
                .await?;
            // Premultiplied mix: (1-w) * original + w * filtered, including alpha.
            self.plan
                .stamp(result, coverage, Affine::IDENTITY, 1., Blend::In, &[]);
            self.plan
                .stamp(target, coverage, Affine::IDENTITY, 1., Blend::Erase, &[]);
            self.plan
                .stamp(target, result, Affine::IDENTITY, 1., Blend::Add, &[]);
        }
        Ok(())
    }
    fn adjustment_progress(&self, i: usize, intrinsic: bool) -> f64 {
        match self.reveal(i, intrinsic) {
            Some(Reveal::Adjust(t)) => *t,
            _ => 1.,
        }
    }
    async fn node(
        &mut self,
        i: usize,
        target: usize,
        parent: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
    ) -> Result<()> {
        self.pacer.checkpoint().await?;
        if depth > 70 {
            return Err("图层或蒙版嵌套过深".into());
        }
        let n = &self.scene.nodes[i];
        if !self.visible(i, intrinsic)
            || self.playing(intrinsic) && !self.frame.as_ref().unwrap().visible(i)
        {
            return Ok(());
        }
        let m = parent * n.matrix;
        if n.tag == "adjustmentLayer" {
            return self.adjust(i, target, m, intrinsic, depth).await;
        }
        if let Some(b) = self
            .scene
            .shaders
            .nodes
            .get(&i)
            .into_iter()
            .flatten()
            .find(|b| b.source.is_some())
        {
            if self.bypass.contains(&b.address) {
                return Ok(());
            }
            let b = b.clone();
            let r = self.plan.layers[target].rect();
            let subsequent = self
                .bindings(i)
                .into_iter()
                .skip_while(|v| v.address != b.address)
                .skip(1)
                .collect::<Vec<_>>();
            for step in &subsequent {
                self.bypass.insert(step.address.clone());
            }
            let mask = self.plan.surface(r.width() as u32, r.height() as u32);
            self.composite(i, mask, m, clips, intrinsic, depth, None)
                .await?;
            for step in &subsequent {
                self.bypass.remove(&step.address);
            }

            let source = self.plan.surface(r.width() as u32, r.height() as u32);
            let j = self.scene.ids[b.source.as_ref().unwrap()];
            if self.layers.explicit_hidden.contains(&j) {
                return Ok(());
            }
            let prev = self.dependency;
            self.dependency = Dependency::Backdrop;
            Box::pin(self.node(j, source, parent, &[], intrinsic, depth + 1)).await?;
            self.dependency = prev;
            let mut shifted = self.shader_pass(mask, source, m, &b, 3, depth).await?;
            for step in &subsequent {
                shifted = self
                    .shader_pass(shifted, shifted, m, step, 2, depth)
                    .await?;
            }
            self.plan
                .stamp(target, mask, Affine::IDENTITY, 1., Blend::Erase, &[]);
            self.plan
                .stamp(target, shifted, Affine::IDENTITY, 1., Blend::Add, &[]);
            return Ok(());
        }
        self.composite(i, target, m, clips, intrinsic, depth, None)
            .await
    }
    async fn composite(
        &mut self,
        i: usize,
        target: usize,
        m: Affine,
        clips: &[Geometry],
        intrinsic: bool,
        depth: usize,
        only: Option<CoverageKind>,
    ) -> Result<()> {
        let n = &self.scene.nodes[i];
        if m.determinant() == 0. {
            return Ok(());
        }
        let window = self.plan.layers[target].rect();
        let bounds = if only.is_some() {
            clips
                .iter()
                .fold(window, |r, g| r.intersect(g.bounds))
                .expand()
                .intersect(window)
        } else {
            m.transform_rect_bbox(n.paint_bounds)
                .inflate(2., 2.)
                .expand()
                .intersect(window)
        };
        if bounds.is_zero_area() && (n.path.is_none() && n.blur > 0. || n.brush.is_some()) {
            return Ok(());
        }
        let obj = shift(n.bounds.x0, n.bounds.y0)
            * Affine::scale_non_uniform(n.bounds.width(), n.bounds.height());
        let mut cuts = clips.to_vec();
        let include = |kind| only.is_none_or(|selected| selected == kind);
        let mask = n.mask.filter(|_| include(CoverageKind::Mask));
        let alpha_to = n.alpha_to.filter(|_| include(CoverageKind::AlphaTo));
        if let Some(j) = n.clip_to.filter(|_| include(CoverageKind::ClipTo)) {
            let base = &self.scene.nodes[j];
            cuts.push(
                self.plan
                    .path_paced(
                        base.path.as_ref().unwrap(),
                        m * n.world.inverse() * base.world,
                        base.s("fill-rule", "nonzero") == "evenodd",
                        self.plan.layers[target].rect(),
                        self.pacer,
                    )
                    .await?,
            );
        }
        let mut complex = None;
        if let Some(j) = n.clip.filter(|_| include(CoverageKind::ClipPath)) {
            let clip = &self.scene.nodes[j];
            let local = if clip.a("clipPathUnits", "") == "objectBoundingBox" {
                obj * clip.matrix
            } else {
                clip.matrix
            };
            let simple = clip.children.len() == 1 && {
                let c = &self.scene.nodes[clip.children[0]];
                c.path.is_some() && c.clip.is_none() && c.mask.is_none() && c.visible()
            };
            if simple {
                let c = &self.scene.nodes[clip.children[0]];
                cuts.push(
                    self.plan
                        .path_paced(
                            c.path.as_ref().unwrap(),
                            m * local * c.matrix,
                            c.s("clip-rule", "nonzero") == "evenodd",
                            self.plan.layers[target].rect(),
                            self.pacer,
                        )
                        .await?,
                );
            } else {
                complex = Some((j, local))
            }
        }
        let opacity = if only.is_some() {
            1.
        } else {
            opacity(n.a("opacity", "1"))? * self.adjustment_progress(i, intrinsic)
        };
        let content = async |p: &mut Self, target, m, clips: &[Geometry]| {
            if only.is_some() || n.tag == "adjustmentLayer" {
                p.flood(target, "white", clips)
            } else {
                p.source(i, target, m, clips, intrinsic, depth).await
            }
        };
        if mask.is_none() && alpha_to.is_none() && complex.is_none() && opacity >= 1. {
            return content(self, target, m, &cuts).await;
        }
        if bounds.is_zero_area() || opacity == 0. {
            return Ok(());
        }
        let w = bounds.width() as u32;
        let h = bounds.height() as u32;
        let local = shift(-bounds.x0, -bounds.y0) * m;
        let layer = self.plan.surface(w, h);
        content(self, layer, local, &[]).await?;
        if let Some((j, tr)) = complex {
            let mask = self.plan.surface(w, h);
            for &c in &self.scene.nodes[j].children {
                self.silhouette(c, mask, local * tr).await?
            }
            self.plan
                .stamp(layer, mask, Affine::IDENTITY, 1., Blend::In, &[]);
        }
        if let Some(j) = alpha_to {
            let mask = self.plan.surface(w, h);
            let base = &self.scene.nodes[j];
            let pm = base
                .parent
                .map(|p| self.scene.nodes[p].world)
                .unwrap_or(Affine::IDENTITY);
            Box::pin(self.node(
                j,
                mask,
                local * n.world.inverse() * pm,
                &[],
                true,
                depth + 1,
            ))
            .await?;
            self.plan
                .stamp(layer, mask, Affine::IDENTITY, 1., Blend::In, &[]);
        }
        if let Some(j) = mask {
            let mask = &self.scene.nodes[j];
            let object = mask.a("maskUnits", "") != "userSpaceOnUse";
            let units = if object {
                Rect::new(0., 0., 1., 1.)
            } else {
                self.scene.view
            };
            let x = coord(mask.a("x", "-10%"), units.width(), units.x0)?;
            let y = coord(mask.a("y", "-10%"), units.height(), units.y0)?;
            let rect = Rect::new(
                x,
                y,
                x + coord(mask.a("width", "120%"), units.width(), 0.)?,
                y + coord(mask.a("height", "120%"), units.height(), 0.)?,
            );
            let mut stencil = self.plan.surface(w, h);
            let reg = self.plan.path(
                &rect.to_path(0.1),
                if object { local * obj } else { local },
                false,
                self.plan.layers[stencil].rect(),
            )?;
            let cm = if mask.a("maskContentUnits", "") == "objectBoundingBox" {
                local * obj
            } else {
                local
            };
            for &c in &mask.painted {
                Box::pin(self.node(c, stencil, cm, &[reg], true, depth + 1)).await?
            }
            if mask.a("mask-type", "luminance") != "alpha" {
                let next = self.plan.surface(w, h);
                let mut d = Draw::new(LUMINANCE, self.plan.layers[stencil].rect());
                d.blend = Blend::Copy;
                d.source = Some(stencil);
                self.plan.draw(next, d, &[]);
                stencil = next;
            }
            self.plan
                .stamp(layer, stencil, Affine::IDENTITY, 1., Blend::In, &[]);
        }
        self.plan.stamp(
            target,
            layer,
            shift(bounds.x0, bounds.y0),
            opacity,
            Blend::Over,
            &cuts,
        );
        Ok(())
    }
}
