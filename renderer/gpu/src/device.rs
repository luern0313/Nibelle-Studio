use crate::geometry::Result;
use crate::plan::{Blend, Draw, Packet, Plan, EXPORT};
use std::collections::{hash_map::Entry, HashMap, HashSet};
use std::sync::{Arc, Mutex};
use wgpu::{self as w, util::DeviceExt};

const COLOR: w::TextureFormat = w::TextureFormat::Rgba8Unorm;
// Live layers and brush coverage can span submissions. Idle textures can be
// reused, but retired brush buffers require a submit to release their storage.
const IDLE_TEXTURE_BYTES: u64 = 64 * 1024 * 1024;
// Pace roughly one full coverage packet, including its input buffers.
const RETIRED_BRUSH_BYTES: u64 = 16 * 1024 * 1024;

// A snapshot can also be borrowed by an in-flight plan. Destroying one
// handle must never invalidate another owner of the same texture.
pub type Image = Arc<Attachment>;
pub struct Attachment {
    pub texture: w::Texture,
    pub view: w::TextureView,
}

#[cfg(target_arch = "wasm32")]
impl Drop for Attachment {
    fn drop(&mut self) {
        self.texture.destroy();
    }
}

// WebGPU bind groups can outlive their JS buffer wrappers. Keep the actual
// handles until the last command buffer has been submitted or abandoned.
#[derive(Default)]
struct DrawBuffers {
    bytes: u64,
    #[cfg(target_arch = "wasm32")]
    handles: Vec<w::Buffer>,
}
impl DrawBuffers {
    fn hold(&mut self, buffer: w::Buffer) -> w::Buffer {
        self.bytes += buffer.size();
        #[cfg(target_arch = "wasm32")]
        self.handles.push(buffer.clone());
        buffer
    }
}
#[cfg(target_arch = "wasm32")]
impl Drop for DrawBuffers {
    fn drop(&mut self) {
        for buffer in &self.handles {
            buffer.destroy();
        }
    }
}

struct BrushSample {
    coverage: w::Buffer,
    buffers: DrawBuffers,
}

/// Reuse render attachments by allocation size. Regular renders
/// borrow a fresh pool; a playback display can keep large ones between frames.
#[derive(Default)]
struct Bucket {
    images: Vec<Image>,
    returns: usize,
}
#[derive(Default)]
pub(crate) struct ImagePool {
    buckets: HashMap<(u32, u32), Bucket>,
    idle_bytes: u64,
}
impl ImagePool {
    fn bytes((w, h): (u32, u32)) -> u64 {
        w as u64 * h as u64 * 4
    }
    pub fn put(&mut self, img: Image) {
        let key = (img.texture.width(), img.texture.height());
        self.idle_bytes += Self::bytes(key);
        let bucket = self.buckets.entry(key).or_default();
        bucket.images.push(img);
        bucket.returns += 1;
    }
    fn matching_size(&self, size: (u32, u32), scratch: bool) -> Option<(u32, u32)> {
        if self
            .buckets
            .get(&size)
            .is_some_and(|b| !b.images.is_empty())
        {
            return Some(size);
        }
        if !scratch {
            return None;
        }
        // A scratch layer only draws through its logical viewport. Bound the
        // cost of clearing unused pixels when reusing a larger attachment.
        let max_bytes = Self::bytes(size) * 2;
        self.buckets
            .iter()
            .filter(|(_, bucket)| !bucket.images.is_empty())
            .map(|(&key, _)| key)
            .filter(|&(w, h)| w >= size.0 && h >= size.1 && Self::bytes((w, h)) <= max_bytes)
            .min_by_key(|&key| (Self::bytes(key), key.0))
    }
    fn take(&mut self, key: (u32, u32)) -> Option<Image> {
        let img = self.buckets.get_mut(&key)?.images.pop()?;
        self.idle_bytes -= Self::bytes(key);
        Some(img)
    }
    fn keep_hot(&mut self, budget: u64) {
        let mut hot: Vec<_> = self.buckets.iter_mut().collect();
        hot.sort_unstable_by_key(|(key, bucket)| {
            std::cmp::Reverse((bucket.returns, key.0 * key.1, key.0))
        });
        self.idle_bytes = 0;
        for (&key, bucket) in hot {
            let bytes = Self::bytes(key);
            bucket
                .images
                .truncate(((budget - self.idle_bytes) / bytes) as usize);
            self.idle_bytes += bytes * bucket.images.len() as u64;
        }
        self.buckets.retain(|_, bucket| !bucket.images.is_empty());
    }
    #[cfg(target_arch = "wasm32")]
    pub fn trim(&mut self) {
        // Evict cold sizes before spending the next frame's budget. A jump
        // may have needed many more attachments than a normal playback step.
        self.buckets.retain(|&(w, h), bucket| {
            bucket.images.truncate(bucket.returns);
            w * h >= 65536 && !bucket.images.is_empty()
        });
        self.keep_hot(IDLE_TEXTURE_BYTES);
        for bucket in self.buckets.values_mut() {
            bucket.returns = 0;
        }
    }
}
pub struct Renderer {
    pub device: w::Device,
    pub queue: w::Queue,
    pub adapter: w::Adapter,
    globals: w::BindGroupLayout,
    assets: w::BindGroupLayout,
    pipelines: [w::RenderPipeline; 5],
    layout: w::PipelineLayout,
    custom_paint: std::cell::RefCell<HashMap<(Arc<str>, usize), w::RenderPipeline>>,
    custom_brush: std::cell::RefCell<HashMap<Arc<str>, w::ComputePipeline>>,
    brush: w::ComputePipeline,
    dummy: Image,
    zero: w::Buffer,
    sampler: w::Sampler,
    failure: Arc<Mutex<Option<String>>>,
}
fn storage(binding: u32, visibility: w::ShaderStages) -> w::BindGroupLayoutEntry {
    w::BindGroupLayoutEntry {
        binding,
        visibility,
        ty: w::BindingType::Buffer {
            ty: w::BufferBindingType::Storage { read_only: true },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}
fn texture(binding: u32) -> w::BindGroupLayoutEntry {
    w::BindGroupLayoutEntry {
        binding,
        visibility: w::ShaderStages::FRAGMENT,
        ty: w::BindingType::Texture {
            sample_type: w::TextureSampleType::Float { filterable: true },
            view_dimension: w::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}
pub(crate) fn image(device: &w::Device, width: u32, height: u32) -> Image {
    let texture = device.create_texture(&w::TextureDescriptor {
        label: Some("Nibelle Engine pigment"),
        size: w::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: w::TextureDimension::D2,
        format: COLOR,
        usage: w::TextureUsages::TEXTURE_BINDING
            | w::TextureUsages::RENDER_ATTACHMENT
            | w::TextureUsages::COPY_SRC
            | w::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&Default::default());
    Arc::new(Attachment { texture, view })
}
fn bind_buffers(
    device: &w::Device,
    layout: &w::BindGroupLayout,
    buffers: &[&w::Buffer],
) -> w::BindGroup {
    let entries: Vec<_> = buffers
        .iter()
        .enumerate()
        .map(|(i, b)| w::BindGroupEntry {
            binding: i as u32,
            resource: b.as_entire_binding(),
        })
        .collect();
    device.create_bind_group(&w::BindGroupDescriptor {
        label: None,
        layout,
        entries: &entries,
    })
}
fn paint_pipeline(
    device: &w::Device,
    layout: &w::PipelineLayout,
    render: &w::ShaderModule,
    mode: usize,
) -> w::RenderPipeline {
    let factors = |src_factor, dst_factor| {
        let part = w::BlendComponent {
            src_factor,
            dst_factor,
            operation: w::BlendOperation::Add,
        };
        Some(w::BlendState {
            color: part,
            alpha: part,
        })
    };
    use w::BlendFactor::*;
    let blend = match mode {
        0 => Some(w::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
        1 => factors(Zero, SrcAlpha),
        2 => None,
        3 => factors(Zero, OneMinusSrcAlpha),
        _ => factors(One, One),
    };
    device.create_render_pipeline(&w::RenderPipelineDescriptor {
        label: Some("Nibelle Engine paint"),
        layout: Some(layout),
        vertex: w::VertexState {
            module: render,
            entry_point: Some("vertex"),
            buffers: &[],
            compilation_options: Default::default(),
        },
        fragment: Some(w::FragmentState {
            module: render,
            entry_point: Some("fragment"),
            targets: &[Some(w::ColorTargetState {
                format: COLOR,
                blend,
                write_mask: w::ColorWrites::ALL,
            })],
            compilation_options: Default::default(),
        }),
        primitive: Default::default(),
        depth_stencil: None,
        multisample: Default::default(),
        multiview: None,
        cache: None,
    })
}
impl Renderer {
    pub async fn open(
        instance: &w::Instance,
        surface: Option<&w::Surface<'_>>,
        software: bool,
    ) -> Result<Self> {
        let adapter = instance
            .request_adapter(&w::RequestAdapterOptions {
                power_preference: w::PowerPreference::HighPerformance,
                force_fallback_adapter: software,
                compatible_surface: surface,
            })
            .await
            .ok_or("没有可用的图形适配器")?;
        if !software && adapter.get_info().device_type == w::DeviceType::Cpu {
            return Err("未找到硬件图形适配器".into());
        }
        let limits = w::Limits::default().using_resolution(adapter.limits());
        let (device, queue) = adapter
            .request_device(
                &w::DeviceDescriptor {
                    label: Some("Nibelle Engine"),
                    required_features: w::Features::empty(),
                    required_limits: limits,
                    memory_hints: w::MemoryHints::MemoryUsage,
                },
                None,
            )
            .await
            .map_err(|e| e.to_string())?;
        device.push_error_scope(w::ErrorFilter::Validation);
        let module = |code: &'static str| {
            device.create_shader_module(w::ShaderModuleDescriptor {
                label: None,
                source: w::ShaderSource::Wgsl(code.into()),
            })
        };
        let render = module(include_str!("render.wgsl"));
        let brush_shader = module(include_str!("brush.wgsl"));
        let globals = device.create_bind_group_layout(&w::BindGroupLayoutDescriptor {
            label: None,
            entries: &[
                storage(0, w::ShaderStages::VERTEX_FRAGMENT),
                storage(1, w::ShaderStages::FRAGMENT),
            ],
        });
        let assets = device.create_bind_group_layout(&w::BindGroupLayoutDescriptor {
            label: None,
            entries: &[
                texture(0),
                w::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: w::ShaderStages::FRAGMENT,
                    ty: w::BindingType::Sampler(w::SamplerBindingType::Filtering),
                    count: None,
                },
                storage(2, w::ShaderStages::FRAGMENT),
                texture(3),
                texture(4),
                texture(5),
                texture(6),
                texture(7),
            ],
        });
        let layout = device.create_pipeline_layout(&w::PipelineLayoutDescriptor {
            label: None,
            bind_group_layouts: &[&globals, &assets],
            push_constant_ranges: &[],
        });
        let pipelines = std::array::from_fn(|i| paint_pipeline(&device, &layout, &render, i));
        let brush = device.create_compute_pipeline(&w::ComputePipelineDescriptor {
            label: Some("Nibelle Engine brush coverage"),
            layout: None,
            module: &brush_shader,
            entry_point: Some("sample"),
            compilation_options: Default::default(),
            cache: None,
        });
        let dummy = image(&device, 1, 1);
        let zero = device.create_buffer(&w::BufferDescriptor {
            label: None,
            size: 4,
            mapped_at_creation: false,
            usage: w::BufferUsages::STORAGE,
        });
        let sampler = device.create_sampler(&w::SamplerDescriptor {
            mag_filter: w::FilterMode::Linear,
            min_filter: w::FilterMode::Linear,
            ..Default::default()
        });
        if let Some(e) = device.pop_error_scope().await {
            return Err(e.to_string());
        }
        let failure = Arc::new(Mutex::new(None));
        #[cfg(not(target_arch = "wasm32"))]
        {
            let lost = failure.clone();
            device.set_device_lost_callback(move |_, reason| {
                *lost.lock().unwrap() = Some(format!("设备丢失：{reason}"));
            });
        }
        let uncaptured = failure.clone();
        device.on_uncaptured_error(Box::new(move |error| {
            *uncaptured.lock().unwrap() = Some(error.to_string());
        }));
        Ok(Self {
            device,
            queue,
            adapter,
            globals,
            assets,
            pipelines,
            layout,
            custom_paint: Default::default(),
            custom_brush: Default::default(),
            brush,
            dummy,
            zero,
            sampler,
            failure,
        })
    }
    fn brush_pipeline(&self, code: &str) -> w::ComputePipeline {
        let hook="nib_ptr=brush.seed.y;load *= clamp(nib_run(nib_prepare(seg.a.xy+p,vec4f(1),s,across/side,mix(seg.origin.z,seg.origin.w,fraction),load)),0.0,1.0);";
        let src = format!(
            "{}\n{code}",
            include_str!("brush.wgsl").replace("// NIB_TEXTURE", hook)
        );
        let module = self.device.create_shader_module(w::ShaderModuleDescriptor {
            label: Some("Nibelle Engine brush texture"),
            source: w::ShaderSource::Wgsl(src.into()),
        });
        self.device
            .create_compute_pipeline(&w::ComputePipelineDescriptor {
                label: None,
                layout: None,
                module: &module,
                entry_point: Some("sample"),
                compilation_options: Default::default(),
                cache: None,
            })
    }
    pub async fn check_programs(&self, scene: &crate::Scene) -> Result<()> {
        self.device.push_error_scope(w::ErrorFilter::Validation);
        let mut plan = Plan::new(1, 1);
        for b in scene.shaders.instances.values() {
            if b.slot == "texture" {
                let _ = self.brush_pipeline(&b.shader);
            } else {
                let mut d = Draw::new(9, plan.layers[0].rect());
                d.shader = Some(b.shader.clone());
                plan.draw(0, d, &[]);
            }
        }
        let res = self.draw(&plan, 0);
        if let Some(e) = self.device.pop_error_scope().await {
            return Err(e.to_string());
        }
        res.map(|_| ())
    }
    pub fn failure(&self) -> Option<String> {
        self.failure.lock().unwrap().clone()
    }
    fn mark_failure(&self, error: impl ToString) -> String {
        let message = error.to_string();
        *self.failure.lock().unwrap() = Some(message.clone());
        message
    }
    fn buffer(&self, data: &[u8], buffers: &mut DrawBuffers) -> Result<w::Buffer> {
        if data.len() as u64 > self.device.limits().max_storage_buffer_binding_size as u64 {
            return Err("绘制批次超出设备的缓冲区上限".into());
        }
        Ok(buffers.hold(
            self.device
                .create_buffer_init(&w::util::BufferInitDescriptor {
                    label: None,
                    contents: if data.is_empty() { &[0; 4] } else { data },
                    usage: w::BufferUsages::STORAGE,
                }),
        ))
    }
    fn sample_brush(
        &self,
        p: &Packet,
        enc: &mut w::CommandEncoder,
        brush_cache: &mut HashMap<Arc<str>, w::ComputePipeline>,
    ) -> Result<BrushSample> {
        let mut buffers = DrawBuffers::default();
        let size = p.pixels as u64 * 4;
        if size > self.device.limits().max_storage_buffer_binding_size as u64 {
            return Err("笔刷采样区超出设备上限".into());
        }
        let result = buffers.hold(self.device.create_buffer(&w::BufferDescriptor {
            label: Some("Nibelle Engine coverage"),
            size,
            mapped_at_creation: false,
            usage: w::BufferUsages::STORAGE,
        }));
        let inputs = [&p.brushes, &p.segments, &p.tasks, &p.refs]
            .map(|v| self.buffer(bytemuck::cast_slice(v), &mut buffers));
        let [b, s, t, r] = inputs;
        let brush = if let Some(code) = &p.shader {
            brush_cache
                .entry(code.clone())
                .or_insert_with(|| self.brush_pipeline(code))
        } else {
            &self.brush
        };
        let group = bind_buffers(
            &self.device,
            &brush.get_bind_group_layout(0),
            &[&b?, &s?, &t?, &r?, &result],
        );
        let mut pass = enc.begin_compute_pass(&Default::default());
        pass.set_pipeline(brush);
        pass.set_bind_group(0, &group, &[]);
        let jobs = p.tasks.len() as u32 / 12;
        let x = jobs.min(1024);
        pass.dispatch_workgroups(x, jobs.div_ceil(x), 1);
        drop(pass);
        Ok(BrushSample {
            coverage: result,
            buffers,
        })
    }
    pub fn draw(&self, plan: &Plan, output: usize) -> Result<Image> {
        crate::render_pacer::immediate(self.draw_paced(
            plan,
            output,
            &mut crate::render_pacer::RenderPacer::immediate(),
        ))
    }
    pub(crate) async fn draw_paced(
        &self,
        plan: &Plan,
        output: usize,
        pacer: &mut crate::render_pacer::RenderPacer,
    ) -> Result<Image> {
        self.draw_with_pool(plan, output, pacer, &mut ImagePool::default())
            .await
    }
    pub(crate) async fn draw_with_pool(
        &self,
        plan: &Plan,
        output: usize,
        pacer: &mut crate::render_pacer::RenderPacer,
        pool: &mut ImagePool,
    ) -> Result<Image> {
        if let Some(error) = self.failure() {
            return Err(error);
        }
        let limit = self.device.limits().max_texture_dimension_2d;
        if plan
            .layers
            .iter()
            .any(|l| l.width > limit || l.height > limit)
        {
            return Err("工作纹理超出设备上限".into());
        }
        let mut buffers = DrawBuffers::default();
        let mut enc = self.device.create_command_encoder(&Default::default());
        let global = bind_buffers(
            &self.device,
            &self.globals,
            &[
                &self.buffer(bytemuck::cast_slice(&plan.commands), &mut buffers)?,
                &self.buffer(bytemuck::cast_slice(&plan.words), &mut buffers)?,
            ],
        );
        let mut render_cache = self.custom_paint.borrow_mut();
        if render_cache.len() > 128 {
            render_cache.clear();
        }
        let mut packet_end = vec![0; plan.packets.len()];
        for (index, step) in plan.steps.iter().enumerate() {
            if let Some(id) = step.packet {
                packet_end[id] = index + 1;
            }
            if let Some(code) = &step.shader {
                pacer.checkpoint().await?;
                let mode = step.blend as usize;
                render_cache.entry((code.clone(), mode)).or_insert_with(|| {
                    let src = format!(
                        "{}\n{}",
                        include_str!("render.wgsl")
                            .replace("// NIB_CUSTOM_HOOK", "colour=nib_fragment(c,p,colour);"),
                        code
                    );
                    let module = self.device.create_shader_module(w::ShaderModuleDescriptor {
                        label: Some("Nibelle Engine artwork"),
                        source: w::ShaderSource::Wgsl(src.into()),
                    });
                    paint_pipeline(&self.device, &self.layout, &module, mode)
                });
            }
        }
        let mut brush_cache = self.custom_brush.borrow_mut();
        if brush_cache.len() > 128 {
            brush_cache.clear();
        }
        let mut samples = HashMap::new();
        let mut retired_bytes = 0;
        let mut live: HashMap<usize, Image> = HashMap::new();
        let mut initialized = HashSet::new();
        for (&id, img) in &plan.retained {
            live.insert(id, img.clone());
            initialized.insert(id);
        }
        let bucket = |n: u32| {
            if n <= 256 {
                n.next_power_of_two()
            } else {
                n.div_ceil(64) * 64
            }
        };
        let allocation_size = |i: usize| {
            let l = &plan.layers[i];
            if i == output {
                (l.width, l.height)
            } else {
                (bucket(l.width).min(limit), bucket(l.height).min(limit))
            }
        };
        let cached_size = |i: usize, pool: &ImagePool| {
            pool.matching_size(
                allocation_size(i),
                cfg!(target_arch = "wasm32") && i != output,
            )
        };
        let allocate = |i: usize, pool: &mut ImagePool| {
            cached_size(i, pool)
                .and_then(|key| pool.take(key))
                .unwrap_or_else(|| {
                    let (w, h) = allocation_size(i);
                    image(&self.device, w, h)
                })
        };
        let clear = |enc: &mut w::CommandEncoder, img: &Image| {
            let pass = enc.begin_render_pass(&w::RenderPassDescriptor {
                label: None,
                color_attachments: &[Some(w::RenderPassColorAttachment {
                    view: &img.view,
                    resolve_target: None,
                    ops: w::Operations {
                        load: w::LoadOp::Clear(w::Color::TRANSPARENT),
                        store: w::StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            drop(pass);
        };
        // After the last use of a pigment, later layers can reuse both its texture and bindings.
        let mut bindings = HashMap::new();
        let mut passes_in_batch = 0;
        let mut i = 0;
        while i < plan.steps.len() {
            pacer.checkpoint().await?;
            let target = plan.steps[i].target;
            // Encode a packet just before its first draw. Even a single target
            // may consume many packets, so allow a pass to end at a packet boundary.
            let mut end = i;
            let mut flush_brushes = false;
            for step in plan.steps[i..]
                .iter()
                .take(1024)
                .take_while(|s| s.target == target)
            {
                end += 1;
                if let Some(id) = step.packet {
                    if let Entry::Vacant(slot) = samples.entry(id) {
                        pacer.checkpoint().await?;
                        let sample =
                            self.sample_brush(&plan.packets[id], &mut enc, &mut brush_cache)?;
                        slot.insert(sample);
                    }
                    if packet_end[id] == end {
                        retired_bytes += samples[&id].buffers.bytes;
                        if cfg!(target_arch = "wasm32") && retired_bytes >= RETIRED_BRUSH_BYTES {
                            flush_brushes = true;
                            break;
                        }
                    }
                }
            }
            let dest = live
                .entry(target)
                .or_insert_with(|| allocate(target, pool))
                .clone();
            let mut groups = HashMap::new();
            for s in &plan.steps[i..end] {
                for id in [s.source, s.second].into_iter().chain(s.inputs).flatten() {
                    let src = live.entry(id).or_insert_with(|| allocate(id, pool));
                    if initialized.insert(id) {
                        clear(&mut enc, src)
                    }
                }
                let key = (s.source, s.second, s.inputs, s.packet);
                groups.entry(key).or_insert_with(|| {
                    let v =
                        |id: Option<usize>| id.and_then(|id| live.get(&id)).unwrap_or(&self.dummy);
                    let textures = (
                        v(s.source).view.clone(),
                        v(s.second).view.clone(),
                        s.inputs.map(|id| v(id).view.clone()),
                        s.packet,
                    );
                    bindings
                        .entry(textures)
                        .or_insert_with(|| {
                            let mut entries = vec![
                                w::BindGroupEntry {
                                    binding: 0,
                                    resource: w::BindingResource::TextureView(&v(s.source).view),
                                },
                                w::BindGroupEntry {
                                    binding: 1,
                                    resource: w::BindingResource::Sampler(&self.sampler),
                                },
                                w::BindGroupEntry {
                                    binding: 2,
                                    resource: s
                                        .packet
                                        .map(|j| &samples[&j].coverage)
                                        .unwrap_or(&self.zero)
                                        .as_entire_binding(),
                                },
                                w::BindGroupEntry {
                                    binding: 3,
                                    resource: w::BindingResource::TextureView(&v(s.second).view),
                                },
                            ];
                            entries.extend(s.inputs.iter().enumerate().map(|(i, id)| {
                                w::BindGroupEntry {
                                    binding: 4 + i as u32,
                                    resource: w::BindingResource::TextureView(&v(*id).view),
                                }
                            }));
                            self.device.create_bind_group(&w::BindGroupDescriptor {
                                label: None,
                                layout: &self.assets,
                                entries: &entries,
                            })
                        })
                        .clone()
                });
            }
            let load = if initialized.insert(target) {
                w::LoadOp::Clear(w::Color::TRANSPARENT)
            } else {
                w::LoadOp::Load
            };
            {
                let mut pass = enc.begin_render_pass(&w::RenderPassDescriptor {
                    label: None,
                    color_attachments: &[Some(w::RenderPassColorAttachment {
                        view: &dest.view,
                        resolve_target: None,
                        ops: w::Operations {
                            load,
                            store: w::StoreOp::Store,
                        },
                    })],
                    ..Default::default()
                });
                let l = &plan.layers[target];
                pass.set_viewport(0., 0., l.width as f32, l.height as f32, 0., 1.);
                pass.set_bind_group(0, &global, &[]);
                let mut last = None;
                let mut bound = None;
                for j in i..end {
                    let s = &plan.steps[j];
                    let pipeline = (s.blend as usize, s.shader.as_ref());
                    if last != Some(pipeline) {
                        let current = match &s.shader {
                            Some(code) => &render_cache[&(code.clone(), pipeline.0)],
                            None => &self.pipelines[pipeline.0],
                        };
                        pass.set_pipeline(current);
                        last = Some(pipeline);
                    }
                    let key = (s.source, s.second, s.inputs, s.packet);
                    if bound != Some(key) {
                        pass.set_bind_group(1, &groups[&key], &[]);
                        bound = Some(key)
                    }
                    pass.draw(0..6, j as u32..j as u32 + 1);
                }
            }
            for s in &plan.steps[i..end] {
                for id in [Some(s.target), s.source, s.second]
                    .into_iter()
                    .chain(s.inputs)
                    .flatten()
                {
                    if id != output
                        && plan.layers[id].last < end
                        && !plan.retained.contains_key(&id)
                    {
                        if let Some(img) = live.remove(&id) {
                            pool.put(img);
                        }
                    }
                }
            }
            i = end;
            passes_in_batch += 1;
            let Some(next) = plan.steps.get(i) else {
                break;
            };
            // Trim only if the next target would grow the working set.
            let trim_pool = cfg!(target_arch = "wasm32")
                && pool.idle_bytes >= IDLE_TEXTURE_BYTES
                && !live.contains_key(&next.target)
                && cached_size(next.target, pool).is_none();
            let pressure = trim_pool || flush_brushes;
            if passes_in_batch == 256 || pressure {
                // Thousands of isolated brush and blur passes otherwise keep a single
                // driver command buffer (and its tracking data) alive until readback.
                let batch = std::mem::replace(
                    &mut enc,
                    self.device.create_command_encoder(&Default::default()),
                );
                let submitted = self.queue.submit(Some(batch.finish()));
                // Resources referenced by encoded commands must survive submit.
                // Keep a small set of hot sizes to avoid reallocation on every blur.
                if trim_pool {
                    pool.keep_hot(IDLE_TEXTURE_BYTES / 4);
                }
                let before = samples.len();
                samples.retain(|&id, _| packet_end[id] > i);
                if pressure || samples.len() != before {
                    bindings.clear();
                }
                #[cfg(not(target_arch = "wasm32"))]
                self.device
                    .poll(w::Maintain::WaitForSubmissionIndex(submitted));
                #[cfg(target_arch = "wasm32")]
                {
                    let _ = submitted;
                    // Unpaced foreground submissions still count toward the next limit.
                    if pacer.submitted(pressure).await? {
                        retired_bytes = 0;
                    }
                }
                passes_in_batch = 0;
            }
        }
        let result = live
            .remove(&output)
            .unwrap_or_else(|| allocate(output, pool));
        if !initialized.contains(&output) {
            clear(&mut enc, &result)
        }
        self.queue.submit(Some(enc.finish()));
        Ok(result)
    }
    pub async fn pixels(&self, plan: Plan, background: Option<[u8; 3]>) -> Result<Vec<u8>> {
        self.pixels_paced(
            plan,
            background,
            &mut crate::render_pacer::RenderPacer::immediate(),
        )
        .await
    }
    pub(crate) async fn pixels_paced(
        &self,
        mut plan: Plan,
        background: Option<[u8; 3]>,
        pacer: &mut crate::render_pacer::RenderPacer,
    ) -> Result<Vec<u8>> {
        let rect = plan.layers[0].rect();
        let (width, height) = (rect.width() as u32, rect.height() as u32);
        let out = plan.surface(width, height);
        let mut d = Draw::new(EXPORT, rect);
        if let Some([r, g, b]) = background {
            d.custom = [r as f32 / 255., g as f32 / 255., b as f32 / 255., 1.];
        }
        d.source = Some(0);
        d.blend = Blend::Copy;
        plan.draw(out, d, &[]);
        plan.layers[0].last = plan.steps.len() - 1;
        let img = self.draw_paced(&plan, out, pacer).await?;
        drop(plan);
        let stride =
            (width * 4).div_ceil(w::COPY_BYTES_PER_ROW_ALIGNMENT) * w::COPY_BYTES_PER_ROW_ALIGNMENT;
        let mut readback = DrawBuffers::default();
        let buffer = readback.hold(self.device.create_buffer(&w::BufferDescriptor {
            label: Some("Nibelle Engine final readback"),
            size: stride as u64 * height as u64,
            mapped_at_creation: false,
            usage: w::BufferUsages::COPY_DST | w::BufferUsages::MAP_READ,
        }));
        let mut encoder = self.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            img.texture.as_image_copy(),
            w::TexelCopyBufferInfo {
                buffer: &buffer,
                layout: w::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(stride),
                    rows_per_image: Some(height),
                },
            },
            w::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        self.queue.submit(Some(encoder.finish()));
        drop(img);
        let slice = buffer.slice(..);
        let (tx, rx) = futures_channel::oneshot::channel();
        slice.map_async(w::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        #[cfg(not(target_arch = "wasm32"))]
        self.device.poll(w::Maintain::Wait);
        rx.await
            .map_err(|e| self.mark_failure(e))?
            .map_err(|e| self.mark_failure(e))?;
        if let Some(error) = self.failure() {
            return Err(error);
        }
        let mapped = slice.get_mapped_range();
        let mut rgba = Vec::with_capacity(width as usize * height as usize * 4);
        for row in mapped.chunks_exact(stride as usize) {
            rgba.extend_from_slice(&row[..width as usize * 4])
        }
        drop(mapped);
        buffer.unmap();
        Ok(rgba)
    }
}
