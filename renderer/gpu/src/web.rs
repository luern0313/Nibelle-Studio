use crate::{
    geometry::opacity,
    output::write_png_paced,
    package::{Artwork, NS, VERSION, VERSION_ATTR},
    render_pacer::RenderPacer,
    Renderer, Scene, ViewState,
};
use kurbo::{Affine, BezPath, PathEl};
use std::{
    cell::RefCell,
    collections::{HashMap, HashSet},
    rc::Rc,
};
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, OffscreenCanvas};
use wgpu as w;

// wasm32's panic=abort appears as "unreachable" in JS. Keep the Rust location
// available in browser diagnostics, including when the engine lives in a worker.
#[wasm_bindgen(start)]
pub fn install_diagnostics() {
    std::panic::set_hook(Box::new(|panic| {
        web_sys::console::error_1(&JsValue::from_str(&panic.to_string()));
    }));
}

fn js_error(e: impl ToString) -> JsValue {
    JsValue::from_str(&e.to_string())
}

fn subpaths(path: &BezPath) -> impl Iterator<Item = &[PathEl]> + Clone {
    path.elements()
        .chunk_by(|_, next| !matches!(next, PathEl::MoveTo(_)))
}

// Kurbo skips stationary contours, even for round caps. Examining control points
// also preserves curves that return to their own start after moving.
fn contour_moves(path: &[PathEl]) -> bool {
    let Some((PathEl::MoveTo(start), rest)) = path.split_first() else {
        return false;
    };
    rest.iter().any(|element| match element {
        PathEl::LineTo(end) => end != start,
        PathEl::QuadTo(control, end) => control != start || end != start,
        PathEl::CurveTo(first, second, end) => first != start || second != start || end != start,
        _ => false,
    })
}

fn pick_stroke_center(path: &BezPath) -> Option<String> {
    let contours = subpaths(path);
    // A bare MoveTo has no stroke in Canvas2D either.
    if contours
        .clone()
        .all(|contour| contour.len() == 1 || contour_moves(contour))
    {
        return None;
    }
    let ink: BezPath = contours
        .filter(|contour| contour_moves(contour))
        .flatten()
        .copied()
        .collect();
    Some(ink.to_svg())
}

// Keep the authored phase but don't widen a zero-length butt dash into a dot.
// Return an empty pattern when every on-interval vanishes.
fn pick_dashes(n: &crate::scene::Node) -> Option<(f64, Vec<f64>)> {
    if n.path.is_none() || n.brush.is_some() || n.s("stroke", "none") == "none" {
        return None;
    }
    let (offset, pattern) = n.dashes().ok().flatten()?;
    if matches!(n.s("stroke-linecap", "butt"), "round" | "square")
        || pattern.iter().step_by(2).all(|len| *len > 0.)
    {
        return Some((offset, pattern));
    }
    let Some(first) = (0..pattern.len()).step_by(2).find(|&i| pattern[i] > 0.) else {
        return Some((0., Vec::new()));
    };
    let mut compact = Vec::new();
    for i in (first..first + pattern.len()).step_by(2) {
        let i = i % pattern.len();
        if pattern[i] > 0. {
            compact.push(pattern[i]);
            compact.push(pattern[i + 1]);
        } else {
            *compact.last_mut().unwrap() += pattern[i + 1];
        }
    }
    Some((offset - pattern[..first].iter().sum::<f64>(), compact))
}

async fn dash_center_svg(
    path: &BezPath,
    offset: f64,
    pattern: &[f64],
    pacer: &mut RenderPacer,
) -> Result<String, JsValue> {
    if pattern.is_empty() {
        return Ok(String::new());
    }
    let mut dashes = BezPath::new();
    for (index, element) in kurbo::dash(path.iter(), offset, pattern).enumerate() {
        if index % 128 == 0 {
            pacer.checkpoint().await.map_err(js_error)?;
        }
        dashes.push(element);
    }

    let mut svg = Vec::new();
    let mut ink = BezPath::new();
    for (index, subpath) in subpaths(&dashes).enumerate() {
        if index % 128 == 0 {
            pacer.checkpoint().await.map_err(js_error)?;
        }
        if contour_moves(subpath) {
            ink.extend(subpath.iter().copied());
            if ink.elements().len() >= 256 {
                ink.write_to(&mut svg).map_err(js_error)?;
                svg.push(b' ');
                ink.truncate(0);
            }
        }
    }
    ink.write_to(&mut svg).map_err(js_error)?;
    String::from_utf8(svg).map_err(js_error)
}

#[wasm_bindgen]
pub struct GpuDrawing {
    artwork: Rc<Artwork>,
    scene: Scene,
    state: ViewState,
}
#[wasm_bindgen]
impl GpuDrawing {
    #[wasm_bindgen(constructor)]
    pub fn new(source: &str) -> Result<GpuDrawing, JsValue> {
        Self::from_artwork(Artwork {
            xml: source.into(),
            files: Default::default(),
        })
    }
    pub fn open(name: &str, bytes: &[u8]) -> Result<GpuDrawing, JsValue> {
        Self::from_artwork(Artwork::from_bytes(name.as_ref(), bytes).map_err(js_error)?)
    }
    pub fn swatch(&self, address: &str) -> Result<GpuDrawing, JsValue> {
        Ok(Self {
            scene: self
                .artwork
                .swatch(&self.scene, Some(address), None)
                .map_err(js_error)?,
            artwork: self.artwork.clone(),
            state: ViewState::default(),
        })
    }
    /// The standard swatch of one texture, material or effect resource, used or not.
    pub fn swatch_resource(&self, id: &str) -> Result<GpuDrawing, JsValue> {
        Ok(Self {
            scene: self
                .artwork
                .swatch(&self.scene, None, Some(id))
                .map_err(js_error)?,
            artwork: self.artwork.clone(),
            state: ViewState::default(),
        })
    }
    /// A brush sample sheet. The caller writes the `body` of a `width` × `height`
    /// sheet in the paint namespace. Each brush texture named in `textures`, a JSON
    /// array of resource IDs, is copied verbatim from this artwork with every module,
    /// program and layout and its own assets, as the CLI swatch does, and the sheet
    /// reads this package's files.
    pub fn sample(
        &self,
        width: f64,
        height: f64,
        body: &str,
        textures: &str,
    ) -> Result<GpuDrawing, JsValue> {
        if !(width.is_finite() && height.is_finite() && width > 0. && height > 0.) {
            return Err(js_error("试笔画布尺寸无效"));
        }
        let ids: Vec<String> = serde_json::from_str(textures).map_err(js_error)?;
        let mut keep = HashSet::new();
        for id in &ids {
            let texture = self
                .scene
                .shaders
                .instances
                .get(id)
                .filter(|b| b.slot == "texture")
                .ok_or_else(|| js_error(format!("找不到笔刷纹理 {id}")))?;
            keep.insert(id.as_str());
            keep.extend(texture.tip.as_deref());
            keep.extend(texture.guide.as_deref());
        }
        let defs = if keep.is_empty() {
            String::new()
        } else {
            definitions(&self.artwork.xml, &keep).map_err(js_error)?
        };
        let xml = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="{NS}" width="{width}" height="{height}" viewBox="0 0 {width} {height}" {VERSION_ATTR}="{VERSION}">{defs}{body}</svg>"#
        );
        Ok(Self {
            scene: Scene::parse_resources(&xml, &self.artwork.files).map_err(js_error)?,
            artwork: self.artwork.clone(),
            state: ViewState::default(),
        })
    }
    pub fn metadata(&self) -> Result<String, JsValue> {
        use serde_json::json;
        let scene = &self.scene;
        let mut report = scene.inspect(None, false).map_err(js_error)?;
        let rect = |r: kurbo::Rect| json!({"x":r.x0,"y":r.y0,"w":r.width(),"h":r.height()});
        report["fit"] = json!(scene.fit().as_coeffs());
        report["width"] = json!(scene.width);
        report["height"] = json!(scene.height);
        // Geometry picking reads the same sRGB channels as the painter, including
        // CSS colours whose original syntax is preserved by browser canvas APIs.
        let values: HashSet<_> = scene
            .nodes
            .iter()
            .filter(|n| n.path.is_some())
            .flat_map(|n| [n.paint_value("fill"), n.paint_value("stroke")])
            .collect();
        let solids: HashMap<_, _> = values
            .into_iter()
            .filter(|v| *v != "none" && !v.starts_with("url("))
            .filter_map(|v| crate::paint::rgba(v).ok().map(|color| (v, color)))
            .collect();
        report["nodes"] = scene.nodes.iter().enumerate().map(|(i, n)| {
            let stroke = n.path.as_ref().filter(|_| {
                let paint = n.paint_value("stroke");
                n.brush.is_none()
                    && paint != "none"
                    && opacity(n.s("stroke-opacity", "1")) != Ok(0.)
                    && opacity(n.a("opacity", "1")) != Ok(0.)
                    && !solids.get(paint).is_some_and(|color| color[3] == 0.)
            });
            json!({
                "type":n.tag,"a":n.attrs,"style":n.style,"path":n.path.is_some(),"pen":n.brush.is_some(),
                "dash":stroke.and_then(|_| pick_dashes(n)),"strokeCenter":stroke.and_then(pick_stroke_center),
                "edgeBlur":n.blur,"m":n.matrix.as_coeffs(),"label":n.label,"brushName":n.brush_name,
                "paintBounds":rect(n.paint_bounds),"bounds":rect(n.bounds),"children":n.children,"painted":n.painted,
                "clip":n.clip,"mask":n.mask,"geometryBase":n.clip_to,"alphaBase":n.alpha_to,
                "bindings":scene.shaders.nodes.get(&i)
            })
        }).collect::<Vec<_>>().into();
        report["solidPaints"] = json!(solids);
        // Every texture, material and effect instance, including those no layer uses.
        report["instances"] = json!(scene.shaders.instances);
        Ok(report.to_string())
    }
    /// Expand only the strokes requested by the selection tool. Indices refer
    /// to the same immutable node table as metadata(), including after a reorder.
    pub async fn dash_centers(
        &self,
        indices: Vec<u32>,
        checkpoint: js_sys::Function,
    ) -> Result<js_sys::Array, JsValue> {
        let mut pacer = RenderPacer::worker(checkpoint, false);
        let centers = js_sys::Array::new();
        for index in indices {
            let node = self
                .scene
                .nodes
                .get(index as usize)
                .ok_or_else(|| js_error("无效节点"))?;
            let center = match (node.path.as_ref(), pick_dashes(node)) {
                (Some(path), Some((offset, pattern))) => {
                    let svg = dash_center_svg(path, offset, &pattern, &mut pacer).await?;
                    JsValue::from_str(&svg)
                }
                _ => JsValue::NULL,
            };
            centers.push(&center);
        }
        Ok(centers)
    }
    pub fn set_layers(&mut self, json: &str) -> Result<(), JsValue> {
        self.state = serde_json::from_str(json).map_err(js_error)?;
        Ok(())
    }
}
/// Copies the named paint definitions and every module, program and layout. Each copy
/// keeps the namespaces in scope at its original position.
fn definitions(xml: &str, keep: &HashSet<&str>) -> Result<String, String> {
    let doc = roxmltree::Document::parse(xml).map_err(|e| e.to_string())?;
    let mut defs = String::new();
    for el in doc
        .descendants()
        .filter(|n| n.is_element() && n.tag_name().namespace() == Some(NS))
    {
        let Some(key) = el.attribute("id") else {
            continue;
        };
        if !keep.contains(key) && !matches!(el.tag_name().name(), "layout" | "program" | "module") {
            continue;
        }
        let mut wrapper = "svg".to_string();
        while el
            .namespaces()
            .any(|ns| ns.name() == Some(wrapper.as_str()))
        {
            wrapper.push('_');
        }
        defs.push_str(&format!(
            r#"<{wrapper}:defs xmlns:{wrapper}="http://www.w3.org/2000/svg""#
        ));
        for ns in el.namespaces() {
            defs.push_str(" xmlns");
            if let Some(name) = ns.name() {
                defs.push(':');
                defs.push_str(name);
            }
            let uri = ns
                .uri()
                .replace('&', "&amp;")
                .replace('"', "&quot;")
                .replace('<', "&lt;");
            defs.push_str(&format!("=\"{uri}\""));
        }
        defs.push('>');
        defs.push_str(&xml[el.range()]);
        defs.push_str(&format!("</{wrapper}:defs>"));
    }
    Ok(defs)
}
impl GpuDrawing {
    fn from_artwork(artwork: Artwork) -> Result<Self, JsValue> {
        Ok(Self {
            scene: artwork.scene().map_err(js_error)?,
            artwork: Rc::new(artwork),
            state: ViewState::default(),
        })
    }
}
#[wasm_bindgen]
pub struct GpuEngine {
    instance: w::Instance,
    gpu: Renderer,
    blitters: RefCell<HashMap<w::TextureFormat, Rc<w::util::TextureBlitter>>>,
}
#[wasm_bindgen]
pub struct GpuDisplay {
    surface: w::Surface<'static>,
    config: w::SurfaceConfiguration,
    blitter: Rc<w::util::TextureBlitter>,
    retained: Option<crate::device::Image>,
    playback: Option<crate::playback::Playback>,
    pool: crate::device::ImagePool,
}
#[wasm_bindgen]
impl GpuDisplay {
    pub fn begin_playback(
        &mut self,
        drawing: &GpuDrawing,
        state: &str,
    ) -> Result<Vec<f64>, JsValue> {
        let layers = serde_json::from_str(state).map_err(js_error)?;
        let playback = crate::playback::Playback::new(&drawing.scene, layers).map_err(js_error)?;
        let metrics = playback.metrics(&drawing.scene);
        self.playback = Some(playback);
        Ok(metrics)
    }
}
impl GpuDisplay {
    fn show(&self, gpu: &Renderer) -> Result<(), JsValue> {
        let image = self
            .retained
            .as_ref()
            .ok_or_else(|| js_error("没有可显示的表面"))?;
        let frame = self.surface.get_current_texture().map_err(js_error)?;
        let mut enc = gpu.device.create_command_encoder(&Default::default());
        let target = frame.texture.create_view(&Default::default());
        self.blitter
            .copy(&gpu.device, &mut enc, &image.view, &target);
        gpu.queue.submit(Some(enc.finish()));
        frame.present();
        Ok(())
    }
}
#[wasm_bindgen]
impl GpuEngine {
    pub async fn open() -> Result<GpuEngine, JsValue> {
        let instance = w::Instance::new(&w::InstanceDescriptor {
            backends: w::Backends::BROWSER_WEBGPU,
            ..Default::default()
        });
        let gpu = Renderer::open(&instance, None, false)
            .await
            .map_err(js_error)?;
        Ok(GpuEngine {
            gpu,
            instance,
            blitters: RefCell::new(HashMap::new()),
        })
    }
    pub fn is_lost(&self) -> bool {
        self.gpu.failure().is_some()
    }
    pub fn attach(&self, canvas: HtmlCanvasElement) -> Result<GpuDisplay, JsValue> {
        self.attach_target(w::SurfaceTarget::Canvas(canvas))
    }
    pub fn attach_offscreen(&self, canvas: OffscreenCanvas) -> Result<GpuDisplay, JsValue> {
        self.attach_target(w::SurfaceTarget::OffscreenCanvas(canvas))
    }
}
impl GpuEngine {
    fn attach_target(&self, target: w::SurfaceTarget<'static>) -> Result<GpuDisplay, JsValue> {
        let surface = self.instance.create_surface(target).map_err(js_error)?;
        let mut config = surface
            .get_default_config(&self.gpu.adapter, 1, 1)
            .ok_or_else(|| js_error("此画布无法使用 GPU"))?;
        config.alpha_mode = w::CompositeAlphaMode::PreMultiplied;
        config.format = config.format.remove_srgb_suffix();
        let blitter = self
            .blitters
            .borrow_mut()
            .entry(config.format)
            .or_insert_with(|| {
                Rc::new(w::util::TextureBlitter::new(
                    &self.gpu.device,
                    config.format,
                ))
            })
            .clone();
        config.width = 0;
        config.height = 0;
        Ok(GpuDisplay {
            surface,
            config,
            blitter,
            retained: None,
            playback: None,
            pool: Default::default(),
        })
    }
}
#[wasm_bindgen]
impl GpuEngine {
    /// The worker owns every borrowed object until this promise settles.
    pub async fn render(
        &self,
        drawing: &GpuDrawing,
        display: &mut GpuDisplay,
        width: u32,
        height: u32,
        matrix: &[f64],
        rect: &[u32],
        checkpoint: js_sys::Function,
        background: bool,
    ) -> Result<(), JsValue> {
        let mut pacer = crate::render_pacer::RenderPacer::worker(checkpoint, background);
        self.render_inner(drawing, display, width, height, matrix, rect, &mut pacer)
            .await
    }
    pub fn present(
        &self,
        drawing: &GpuDrawing,
        display: &mut GpuDisplay,
        width: u32,
        height: u32,
        matrix: &[f64],
    ) -> Result<(), JsValue> {
        crate::render_pacer::immediate(self.render_inner(
            drawing,
            display,
            width,
            height,
            matrix,
            &[],
            &mut crate::render_pacer::RenderPacer::immediate(),
        ))
    }
    pub fn patch(
        &self,
        drawing: &GpuDrawing,
        display: &mut GpuDisplay,
        rect: &[u32],
        matrix: &[f64],
    ) -> Result<(), JsValue> {
        crate::render_pacer::immediate(self.render_inner(
            drawing,
            display,
            display.config.width,
            display.config.height,
            matrix,
            rect,
            &mut crate::render_pacer::RenderPacer::immediate(),
        ))
    }
}
impl GpuEngine {
    fn configure(
        &self,
        display: &mut GpuDisplay,
        width: u32,
        height: u32,
        matrix: &[f64],
    ) -> Result<[f64; 6], JsValue> {
        if self.is_lost() {
            return Err(js_error("GPU 设备已丢失"));
        }
        if width == 0
            || height == 0
            || width.max(height) > self.gpu.device.limits().max_texture_dimension_2d
        {
            return Err(js_error("视口超出设备上限"));
        }
        let m: [f64; 6] = matrix.try_into().map_err(|_| js_error("无效视口"))?;
        let resized = display.config.width != width || display.config.height != height;
        if resized {
            display.pool = Default::default();
            display.retained = None;
            if let Some(playback) = &mut display.playback {
                playback.clear();
            }
            display.config.width = width;
            display.config.height = height;
            display.surface.configure(&self.gpu.device, &display.config);
        }
        Ok(m)
    }
    async fn render_inner(
        &self,
        drawing: &GpuDrawing,
        display: &mut GpuDisplay,
        width: u32,
        height: u32,
        matrix: &[f64],
        rect: &[u32],
        pacer: &mut crate::render_pacer::RenderPacer,
    ) -> Result<(), JsValue> {
        let m = self.configure(display, width, height, matrix)?;
        if rect.is_empty() || display.retained.is_none() {
            let plan = drawing
                .scene
                .plan_paced(width, height, Affine::new(m), &drawing.state, pacer)
                .await
                .map_err(js_error)?;
            let image = self
                .gpu
                .draw_paced(&plan, 0, pacer)
                .await
                .map_err(js_error)?;
            display.retained = Some(image);
            return display.show(&self.gpu);
        }
        let [x, y, w, h]: [u32; 4] = rect.try_into().map_err(|_| js_error("无效补绘区域"))?;
        if w == 0 || h == 0 {
            return Ok(());
        }
        if x.checked_add(w).is_none_or(|r| r > display.config.width)
            || y.checked_add(h).is_none_or(|b| b > display.config.height)
        {
            return Err(js_error("补绘区域超出画布"));
        }
        let plan = drawing
            .scene
            .plan_paced(
                w,
                h,
                Affine::translate((-(x as f64), -(y as f64))) * Affine::new(m),
                &drawing.state,
                pacer,
            )
            .await
            .map_err(js_error)?;
        let part = self
            .gpu
            .draw_paced(&plan, 0, pacer)
            .await
            .map_err(js_error)?;
        let base = display
            .retained
            .as_ref()
            .ok_or_else(|| js_error("没有可补绘的表面"))?;
        let mut dest = base.texture.as_image_copy();
        dest.origin = w::Origin3d { x, y, z: 0 };
        let mut enc = self.gpu.device.create_command_encoder(&Default::default());
        enc.copy_texture_to_texture(
            part.texture.as_image_copy(),
            dest,
            w::Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
        );
        self.gpu.queue.submit(Some(enc.finish()));
        display.show(&self.gpu)
    }
}
#[wasm_bindgen]
impl GpuEngine {
    pub async fn play_frame(
        &self,
        drawing: &GpuDrawing,
        display: &mut GpuDisplay,
        width: u32,
        height: u32,
        matrix: &[f64],
        index: usize,
        progress: f64,
        checkpoint: js_sys::Function,
    ) -> Result<Vec<f64>, JsValue> {
        let viewport = Affine::new(self.configure(display, width, height, matrix)?);
        let playback = display
            .playback
            .as_mut()
            .ok_or_else(|| js_error("绘制演示已结束"))?;
        let mut pacer = RenderPacer::worker(checkpoint, false);
        let result = async {
            let (state, layers, frame, tip) =
                playback.frame(&drawing.scene, &self.gpu.device, index, progress)?;
            let plan = drawing
                .scene
                .plan_view(
                    width,
                    height,
                    viewport,
                    state,
                    layers,
                    Some(frame),
                    &mut pacer,
                )
                .await?;
            if let Some(previous) = display.retained.take() {
                display.pool.put(previous);
            }
            let image = self
                .gpu
                .draw_with_pool(&plan, 0, &mut pacer, &mut display.pool)
                .await?;
            Ok::<_, String>((image, tip))
        }
        .await;
        display.pool.trim();
        let (image, tip) = result.map_err(|e| {
            playback.clear();
            js_error(e)
        })?;
        playback.keep_path(index);
        display.retained = Some(image);
        display.show(&self.gpu)?;
        Ok(tip)
    }
    pub async fn export_png(
        &self,
        drawing: &GpuDrawing,
        scale: f64,
        checkpoint: Option<js_sys::Function>,
    ) -> Result<Vec<u8>, JsValue> {
        let mut pacer = match checkpoint {
            Some(callback) => crate::render_pacer::RenderPacer::worker(callback, true),
            None => crate::render_pacer::RenderPacer::immediate(),
        };
        let window = drawing
            .scene
            .regions(&[None], 0, scale)
            .map_err(js_error)?
            .remove(0);
        let mut bytes = Vec::new();
        write_png_paced(
            &mut bytes,
            &drawing.scene,
            &self.gpu,
            &drawing.state,
            &window,
            None,
            &mut pacer,
        )
        .await
        .map_err(js_error)?;
        Ok(bytes)
    }
}
