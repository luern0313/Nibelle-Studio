use crate::geometry::Result;
use crate::render_pacer::RenderPacer;
use crate::{Scene, ViewState};
use kurbo::Affine;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct Selection {
    pub layers: Vec<String>,
    pub hide: Vec<String>,
    pub roles: Vec<String>,
    pub pass: String,
}
impl Scene {
    pub fn select(&self, options: &Selection) -> Result<ViewState> {
        if options.layers.is_empty()
            && options.hide.is_empty()
            && options.roles.is_empty()
            && matches!(options.pass.as_str(), "" | "all")
        {
            return Ok(ViewState::default());
        }
        let resolve = |s: &String| {
            self.ids
                .get(s)
                .or_else(|| self.addresses.get(s))
                .copied()
                .filter(|i| !self.nodes[*i].address.is_empty())
                .ok_or_else(|| format!("找不到绘画图层或对象 {s}"))
        };
        let mut selected = options
            .layers
            .iter()
            .map(resolve)
            .collect::<Result<HashSet<_>>>()?;
        let excluded = options
            .hide
            .iter()
            .map(resolve)
            .collect::<Result<HashSet<_>>>()?;
        // Keep solo exports in step with the layer panel. Soloing an adjustment
        // includes its input; soloing artwork retains later adjustments in scope.
        for id in selected.clone() {
            if self.nodes[id].tag == "adjustmentLayer" {
                if let Some(p) = self.nodes[id].parent {
                    selected.extend(
                        self.nodes[p]
                            .painted
                            .iter()
                            .copied()
                            .take_while(|j| *j != id)
                            .filter(|j| self.nodes[*j].layer_visible() && !excluded.contains(j)),
                    );
                }
            } else {
                let mut child = id;
                while let Some(p) = self.nodes[child].parent {
                    selected.extend(
                        self.nodes[p]
                            .painted
                            .iter()
                            .copied()
                            .skip_while(|j| *j != child)
                            .skip(1)
                            .filter(|j| {
                                self.nodes[*j].tag == "adjustmentLayer"
                                    && self.nodes[*j].layer_visible()
                                    && !excluded.contains(j)
                            }),
                    );
                    child = p;
                }
            }
        }
        let mut ancestors = HashSet::new();
        for id in &selected {
            let mut i = Some(*id);
            while let Some(j) = i {
                ancestors.insert(j);
                i = self.nodes[j].parent;
            }
        }
        let mut state = ViewState::default();
        state.dependency_hidden = options.hide.clone();
        let mut stack = vec![(0, false)];
        while let Some((i, inside)) = stack.pop() {
            let n = &self.nodes[i];
            let inside = inside || selected.contains(&i);
            let allow =
                ancestors.contains(&i) || n.layer_visible() && (selected.is_empty() || inside);
            let role = (options.roles.is_empty() || options.roles.contains(&n.role))
                && match options.pass.as_str() {
                    "ink" => n.role == "ink",
                    "paint" => n.role != "ink",
                    _ => true,
                };
            let show = allow && !excluded.contains(&i) && (n.path.is_none() || role);
            if show && !n.visible() {
                state.visible.push(n.address.clone())
            } else if !show && n.visible() {
                state.hidden.push(n.address.clone())
            }
            stack.extend(n.painted.iter().map(|j| (*j, inside)));
        }
        Ok(state)
    }
    pub fn output_size(&self, scale: f64) -> Result<[u64; 2]> {
        let dimension = |v: f64| -> Result<u64> {
            let n = (v * scale).round();
            if !(1.0..=9007199254740991.).contains(&n) {
                Err("无效的输出尺寸".into())
            } else {
                Ok(n as u64)
            }
        };
        Ok([dimension(self.width)?, dimension(self.height)?])
    }
    pub fn regions(
        &self,
        regions: &[Option<[u64; 4]>],
        context: u64,
        scale: f64,
    ) -> Result<Vec<Window>> {
        let [w, h] = self.output_size(1.)?;
        let [ow, oh] = self.output_size(scale)?;
        let edge = |v: u64, size: u64, pixels: u64| {
            ((2 * v as u128 * pixels as u128 + size as u128) / (2 * size as u128)) as u64
        };
        regions
            .iter()
            .map(|a| {
                let [x, y, rw, rh] = a.unwrap_or([0, 0, w, h]);
                if rw == 0
                    || rh == 0
                    || x.checked_add(rw).is_none_or(|r| r > w)
                    || y.checked_add(rh).is_none_or(|b| b > h)
                {
                    return Err("选区超出原图范围".into());
                }
                let l = x.saturating_sub(context);
                let t = y.saturating_sub(context);
                let r = (x + rw).saturating_add(context).min(w);
                let b = (y + rh).saturating_add(context).min(h);
                let left = edge(l, w, ow);
                let top = edge(t, h, oh);
                let width = edge(r, w, ow) - left;
                let height = edge(b, h, oh) - top;
                if width == 0
                    || height == 0
                    || width > 16384
                    || height > 16384
                    || width * height > 64_000_000
                {
                    return Err("输出尺寸无效或过大，请调整倍率（最多 6400 万像素）".into());
                }
                Ok(Window {
                    region: [l, t, r - l, b - t],
                    pixels: [width as u32, height as u32],
                    viewport: Affine::translate((-(left as f64), -(top as f64)))
                        * Affine::scale_non_uniform(
                            ow as f64 / self.width,
                            oh as f64 / self.height,
                        ),
                })
            })
            .collect()
    }
}
pub struct Window {
    pub region: [u64; 4],
    pub pixels: [u32; 2],
    pub viewport: Affine,
}
#[derive(Serialize)]
pub struct Output {
    pub region: [u64; 4],
    pub pixels: [u32; 2],
    pub crop: Option<[u32; 4]>,
}
pub async fn write_png<W: std::io::Write>(
    writer: W,
    scene: &Scene,
    gpu: &crate::Renderer,
    state: &ViewState,
    window: &Window,
    background: Option<[u8; 3]>,
) -> Result<()> {
    write_png_paced(
        writer,
        scene,
        gpu,
        state,
        window,
        background,
        &mut RenderPacer::immediate(),
    )
    .await
}
pub(crate) async fn write_png_paced<W: std::io::Write>(
    writer: W,
    scene: &Scene,
    gpu: &crate::Renderer,
    state: &ViewState,
    window: &Window,
    background: Option<[u8; 3]>,
    pacer: &mut RenderPacer,
) -> Result<()> {
    let [w, h] = window.pixels;
    let mut enc = png::Encoder::new(writer, w, h);
    enc.set_color(png::ColorType::Rgba);
    enc.set_depth(png::BitDepth::Eight);
    enc.set_compression(png::Compression::Fast);
    let mut png = enc.write_header().map_err(|e| e.to_string())?;
    let mut stream = png.stream_writer().map_err(|e| e.to_string())?;
    let tile = 1024u32.min(gpu.device.limits().max_texture_dimension_2d);
    for y in (0..h).step_by(tile as usize) {
        let sh = tile.min(h - y);
        let mut band = vec![0u8; w as usize * sh as usize * 4];
        for x in (0..w).step_by(tile as usize) {
            pacer.tile_boundary().await?;
            let sw = tile.min(w - x);
            let m = Affine::translate((-(x as f64), -(y as f64))) * window.viewport;
            let plan = scene.plan_paced(sw, sh, m, state, pacer).await?;
            let rgba = gpu.pixels_paced(plan, background, pacer).await?;
            for (j, row) in rgba.chunks_exact(sw as usize * 4).enumerate() {
                let at = (j * w as usize + x as usize) * 4;
                band[at..at + row.len()].copy_from_slice(row)
            }
        }
        // A wide output band can take much longer to compress than one UI frame.
        for rows in band.chunks(w as usize * 4 * 8) {
            pacer.checkpoint().await?;
            std::io::Write::write_all(&mut stream, rows).map_err(|e| e.to_string())?;
        }
    }
    stream.finish().map_err(|e| e.to_string())?;
    png.finish().map_err(|e| e.to_string())
}
