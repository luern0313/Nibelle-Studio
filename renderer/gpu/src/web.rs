use crate::{
    output::write_png_paced,
    package::{Artwork, NS},
    Renderer, Scene, ViewState,
};
use kurbo::Affine;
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
    pub fn open(bytes: &[u8]) -> Result<GpuDrawing, JsValue> {
        Self::from_artwork(Artwork::from_bytes(bytes).map_err(js_error)?)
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
            r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:nib="urn:nibsvg:paint:2" width="{width}" height="{height}" viewBox="0 0 {width} {height}" data-nibsvg-version="2">{defs}{body}</svg>"#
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
        report["nodes"]=scene.nodes.iter().enumerate().map(|(i,n)|json!({
            "type":n.tag,"a":n.attrs,"style":n.style,"path":n.path.is_some(),"pen":n.brush.is_some(),
            "edgeBlur":n.blur,"m":n.matrix.as_coeffs(),"label":n.label,"brushName":n.brush_name,
            "paintBounds":rect(n.paint_bounds),"bounds":rect(n.bounds),"children":n.children,"painted":n.painted,
            "clip":n.clip,"mask":n.mask,"geometryBase":n.clip_to,"alphaBase":n.alpha_to,
            "bindings":scene.shaders.nodes.get(&i)
        })).collect::<Vec<_>>().into();
        report["width"] = json!(scene.width);
        report["height"] = json!(scene.height);
        // Every texture, material and effect instance, including those no layer uses.
        report["instances"] = json!(scene.shaders.instances);
        Ok(report.to_string())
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
            display.retained = None;
            display.config.width = width;
            display.config.height = height;
            display.surface.configure(&self.gpu.device, &display.config);
        }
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
