use super::{
    area,
    bitmap::{gray, over, save, white},
    decode, input, text, validate_outputs, Rect, Result,
};
use clap::Args;
use image::{Rgba, RgbaImage};
use serde_json::json;
use std::path::{Path, PathBuf};

#[derive(Args)]
pub(crate) struct Reference {
    /// 参考图位图
    #[arg(value_parser = input)]
    source: PathBuf,
    /// 干净 PNG 的输出路径，多区域时按顺序重复
    #[arg(long, required = true)]
    out: Vec<PathBuf>,
    /// 全图像素坐标，可重复指定
    #[arg(long, num_args = 4, value_names = ["X", "Y", "W", "H"])]
    region: Vec<u32>,
    /// 区域四周额外保留的原图像素
    #[arg(long, default_value_t = 0)]
    context: u32,
    /// 最近邻缩放倍率
    #[arg(long, default_value_t = 1.)]
    scale: f64,
    /// 按全图坐标生成辅助网格，间距以原图像素为单位
    #[arg(long)]
    grid: Option<u32>,
    /// 另存灰度辅助图
    #[arg(long, conflicts_with = "edges")]
    gray: bool,
    /// 另存亮度边缘辅助图
    #[arg(long)]
    edges: bool,
}

fn guide_path(out: &Path) -> PathBuf {
    let mut name = out.file_stem().unwrap_or_default().to_owned();
    name.push(".guide.png");
    out.with_file_name(name)
}

// Sample the crop in its own lattice, using Pillow's accumulated half-pixel offset.
fn indices(len: u32, pixels: u32) -> Vec<u32> {
    let step = len as f64 / pixels as f64;
    let mut x = step * 0.5;
    (0..pixels)
        .map(|_| {
            let coord = (x as u32).min(len - 1);
            x += step;
            coord
        })
        .collect()
}

fn save_scaled(path: &Path, im: &RgbaImage, [w, h]: [u32; 2]) -> Result<()> {
    if im.dimensions() == (w, h) {
        return save(path, im);
    }
    let xs = indices(im.width(), w);
    let ys = indices(im.height(), h);
    let scaled = RgbaImage::from_fn(w, h, |x, y| *im.get_pixel(xs[x as usize], ys[y as usize]));
    save(path, &scaled)
}

fn scaled(start: u32, length: u32, full: u32, scale: f64) -> Result<u32> {
    let extent = (full as f64 * scale + 0.5).floor();
    if !extent.is_finite() || extent > u64::MAX as f64 {
        return Err("倍率过大".into());
    }
    let edge = |v: u32| (2 * v as u128 * extent as u128 + full as u128) / (2 * full as u128);
    let width = edge(start + length) - edge(start);
    if !(1..=16384).contains(&width) {
        return Err("输出尺寸无效或过大，请调整倍率".into());
    }
    Ok(width as u32)
}

impl Reference {
    fn guide(&self, src: &RgbaImage, [l, t, w, h]: Rect, region: Rect) -> Result<RgbaImage> {
        let mut canvas = RgbaImage::new(w, h);
        if let Some(grid) = self.grid {
            let stride = grid as u64 * 40u64.div_ceil(grid as u64);
            let col = Rgba([44, 88, 104, 115]);
            for x in ((grid - l % grid) % grid..w).step_by(grid as usize) {
                for y in 0..h {
                    canvas.put_pixel(x, y, col);
                }
                let label = (l + x).to_string();
                if (l + x) as u64 % stride == 0 && x + 3 + text::grid_width(&label) <= w {
                    text::grid_label(&mut canvas, x + 2, 1, &label)?;
                }
            }
            for y in ((grid - t % grid) % grid..h).step_by(grid as usize) {
                for x in 0..w {
                    canvas.put_pixel(x, y, col);
                }
                if (t + y) as u64 % stride == 0 && y + 12 <= h {
                    text::grid_label(&mut canvas, 2, y + 1, &(t + y).to_string())?;
                }
            }
        }
        if [l, t, w, h] != region {
            let [x, y, rw, rh] = region;
            let col = Rgba([36, 178, 159, 220]);
            let (x, y) = (x - l, y - t);
            for i in x..x + rw {
                canvas.put_pixel(i, y, col);
                canvas.put_pixel(i, y + rh - 1, col);
            }
            for j in y..y + rh {
                canvas.put_pixel(x, j, col);
                canvas.put_pixel(x + rw - 1, j, col);
            }
        }
        let lum = |x, y| gray(white(*src.get_pixel(x, y)));
        for (i, j, px) in canvas.enumerate_pixels_mut() {
            let (x, y) = (i + l, j + t);
            let base = if self.edges || self.gray {
                let mut g = lum(x, y);
                if self.edges && x != 0 && y != 0 && x + 1 < src.width() && y + 1 < src.height() {
                    let mut grad = g as i32 * 9;
                    for cy in y - 1..=y + 1 {
                        for cx in x - 1..=x + 1 {
                            grad -= lum(cx, cy) as i32;
                        }
                    }
                    g = grad.clamp(0, 255) as u8;
                }
                Rgba([g, g, g, 255])
            } else {
                *src.get_pixel(x, y)
            };
            *px = over(base, *px);
        }
        Ok(canvas)
    }
    pub(crate) fn run(self) -> Result<()> {
        if !self.scale.is_finite() || self.scale <= 0. {
            return Err("倍率必须为正的有限数".into());
        }
        if self.context != 0 && self.region.is_empty() {
            return Err("--context 需要指定区域和非负边距".into());
        }
        if self.grid == Some(0) {
            return Err("--grid 必须为正整数".into());
        }
        if self.out.len() != (self.region.len() / 4).max(1) {
            return Err("每个 --region 需要一个对应的 --out；全图只指定一个 --out".into());
        }
        let guided = self.grid.is_some() || self.gray || self.edges;
        let guides: Vec<_> = if guided {
            self.out.iter().map(|f| guide_path(f)).collect()
        } else {
            Vec::new()
        };
        validate_outputs(
            self.out.iter().chain(guides.iter()).map(PathBuf::as_path),
            &[&self.source],
        )?;
        let im = decode::read(&self.source)?;
        let (w, h) = im.dimensions();
        let mut crops = Vec::new();
        for i in 0..self.out.len() {
            let r = area(
                (w, h),
                self.region.get(i * 4..i * 4 + 4).and_then(super::rect),
            )?;
            let [x, y, rw, rh] = r;
            let l = x.saturating_sub(self.context);
            let t = y.saturating_sub(self.context);
            let cw = (x + rw).saturating_add(self.context).min(w) - l;
            let ch = (y + rh).saturating_add(self.context).min(h) - t;
            let sw = scaled(l, cw, w, self.scale)?;
            let sh = scaled(t, ch, h, self.scale)?;
            if sw * sh > 64_000_000 {
                return Err("输出尺寸无效或过大，请调整倍率".into());
            }
            crops.push((r, [l, t, cw, ch], [sw, sh]));
        }
        let mut result = Vec::new();
        for (i, (r, crop, size)) in crops.into_iter().enumerate() {
            let [l, t, cw, ch] = crop;
            let out = &self.out[i];
            let part = image::imageops::crop_imm(&im, l, t, cw, ch).to_image();
            save_scaled(out, &part, size)?;
            let mut row = json!({"file":out,"region":crop,"pixels":size});
            if guided {
                let guide = self.guide(&im, crop, r)?;
                save_scaled(&guides[i], &guide, size)?;
                row["guide"] = json!(guides[i]);
            }
            result.push(row);
        }
        println!("{}", json!(result));
        Ok(())
    }
}
