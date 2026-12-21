use super::{
    area,
    bitmap::{flatten, gray, save},
    decode, elements, ink, input, numerical, open_gpu, rect, render, rounded, text,
    validate_outputs, Rect, Result,
};
use crate::native::{atomic, background};
use clap::Args;
use image::{GrayImage, Luma, Rgb, RgbImage, RgbaImage};
use nibelle_engine::{package::Artwork, Renderer};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Args)]
pub(crate) struct Compare {
    /// 对齐后的全尺寸参考图或改前位图
    #[arg(value_parser = input)]
    reference: PathBuf,
    /// 当前 .nibl、.svg 画稿或位图
    #[arg(value_parser = input)]
    source: PathBuf,
    /// 保存 review.png 和 metrics.json 的目录
    #[arg(long)]
    out: PathBuf,
    /// 上轮画稿或位图，同时计算改动范围
    #[arg(long, value_parser = input)]
    previous: Option<PathBuf>,
    /// 同尺寸白色前景蒙版
    #[arg(long, value_parser = input)]
    mask: Option<PathBuf>,
    /// 按名称提供全图笔路坐标的 JSON 文件
    #[arg(long, value_parser = input)]
    routes: Option<PathBuf>,
    /// 双方统一使用的实色衬底，#RGB 或 #RRGGBB
    #[arg(long, default_value = "#f7f5ef")]
    background: String,
    /// 对照墨迹覆盖和走向
    #[arg(long)]
    ink: bool,
    /// 全图坐标下的单个观察区域
    #[arg(long, action = clap::ArgAction::Set, num_args = 4, value_names = ["X", "Y", "W", "H"])]
    region: Vec<u32>,
}

fn composite(image: &RgbaImage, bg: [u8; 3]) -> RgbImage {
    RgbImage::from_fn(image.width(), image.height(), |x, y| {
        Rgb(flatten(*image.get_pixel(x, y), bg))
    })
}

struct Source {
    pixels: RgbaImage,
    stats: Option<Value>,
}
impl Source {
    async fn read(path: &Path, gpu: &mut Option<Renderer>) -> Result<Self> {
        if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("svg") || ext.eq_ignore_ascii_case("nibl"))
        {
            let art = Artwork::open(path)?;
            let scene = art.scene()?;
            let gpu = match gpu {
                Some(gpu) => gpu,
                None => gpu.insert(open_gpu().await?),
            };
            let pixels = render(gpu, &scene, None).await?;
            Ok(Self {
                pixels,
                stats: Some(elements::element_counts(&art.xml)?),
            })
        } else {
            Ok(Self {
                pixels: decode::read(path)?,
                stats: None,
            })
        }
    }
}

// Keep the four-channel edit test separate from the reference-dependent
// alpha metric: edits in a transparent channel also count on opaque references.
fn edit(
    previous: &(RgbImage, RgbaImage),
    rgb: &RgbImage,
    raw: &RgbaImage,
    mask: &GrayImage,
    [x, y, w, h]: Rect,
) -> Value {
    let mut lo = [rgb.width(), rgb.height()];
    let mut hi = [0, 0];
    let (mut inside, mut outside) = (0u64, 0u64);
    for (i, j, m) in mask.enumerate_pixels() {
        if m[0] == 0 {
            continue;
        }
        let prev = previous.0[(i, j)];
        let now = rgb[(i, j)];
        if previous.1[(i, j)][3].abs_diff(raw[(i, j)][3]) <= 1
            && (0..3).all(|c| prev[c].abs_diff(now[c]) <= 1)
        {
            continue;
        }
        if i >= x && i < x + w && j >= y && j < y + h {
            inside += 1
        } else {
            outside += 1
        }
        lo[0] = lo[0].min(i);
        lo[1] = lo[1].min(j);
        hi[0] = hi[0].max(i + 1);
        hi[1] = hi[1].max(j + 1);
    }
    let bounds = (inside + outside > 0).then(|| [lo[0], lo[1], hi[0] - lo[0], hi[1] - lo[1]]);
    json!({"changed_inside":inside,"changed_outside":outside,"bounds":bounds})
}

struct Comparison {
    raw: RgbaImage,
    rgb: RgbImage,
    region: Rect,
    mask: GrayImage,
    alpha: bool,
    samples: u64,
    routes: Option<(Value, GrayImage)>,
}
impl Comparison {
    fn metrics(
        &self,
        pixels: &RgbaImage,
        rgb: &RgbImage,
        mut heat: Option<&mut RgbImage>,
    ) -> Value {
        let [x, y, w, h] = self.region;
        let mut sum = [0u64; 4];
        for j in y..y + h {
            for i in x..x + w {
                if self.mask[(i, j)][0] == 0 {
                    continue;
                }
                let mut err = 0;
                for (c, s) in sum.iter_mut().enumerate().take(3) {
                    let d = self.rgb[(i, j)][c].abs_diff(rgb[(i, j)][c]);
                    err = err.max(d);
                    *s += d as u64;
                }
                if self.alpha {
                    let d = self.raw[(i, j)][3].abs_diff(pixels[(i, j)][3]);
                    err = err.max(d);
                    sum[3] += d as u64;
                }
                if let Some(img) = heat.as_deref_mut() {
                    let v = err.saturating_mul(4) as u32;
                    let blend = |a: u32, b: u32| (a + (b - a) * v / 255) as u8;
                    img[(i - x, j - y)] = Rgb([blend(36, 255), blend(31, 152), blend(39, 95)]);
                }
            }
        }
        let average = |s: u64| s as f64 / self.samples as f64;
        let mut result =
            json!({"rgb_mae":rounded(sum[..3].iter().map(|s|average(*s)).sum::<f64>()/3.,4)});
        if self.alpha {
            result["alpha_mae"] = json!(rounded(average(sum[3]), 4))
        }
        result
    }
    fn panel(&self, src: &RgbImage) -> RgbImage {
        let [x, y, w, h] = self.region;
        image::imageops::crop_imm(src, x, y, w, h).to_image()
    }
}

impl Compare {
    pub(crate) async fn run(self) -> Result<()> {
        let review = self.out.join("review.png");
        let metrics = self.out.join("metrics.json");
        let mut inputs = vec![self.reference.as_path(), self.source.as_path()];
        inputs.extend(
            [
                self.previous.as_deref(),
                self.mask.as_deref(),
                self.routes.as_deref(),
            ]
            .into_iter()
            .flatten(),
        );
        validate_outputs([review.as_path(), metrics.as_path()], &inputs)?;
        let bg = background(&self.background)?.ok_or("compare 需要实色衬底来比较 RGB")?;
        let raw = decode::read(&self.reference)?;
        let (width, height) = raw.dimensions();
        let region = area(raw.dimensions(), rect(&self.region))?;
        let [x, y, w, h] = region;
        let mask = if let Some(path) = &self.mask {
            let m = decode::read(path)?;
            if m.dimensions() != raw.dimensions() {
                return Err("前景蒙版与原图尺寸不同".into());
            }
            GrayImage::from_fn(width, height, |i, j| {
                let p = m[(i, j)];
                Luma([if gray(p) as u32 * p[3] as u32 >= 128 * 255 {
                    255
                } else {
                    0
                }])
            })
        } else {
            GrayImage::from_pixel(width, height, Luma([255]))
        };
        let samples = (y..y + h)
            .map(|j| (x..x + w).filter(|&i| mask[(i, j)][0] != 0).count() as u64)
            .sum::<u64>();
        if samples == 0 {
            return Err("前景蒙版没有覆盖选区".into());
        }
        let routes = if let Some(file) = &self.routes {
            let s = fs::read_to_string(file).map_err(|e| e.to_string())?;
            let routes: Value = serde_json::from_str(s.trim_start_matches('\u{feff}'))
                .map_err(|e| e.to_string())?;
            if !routes.is_object() {
                return Err("笔路 JSON 需要用名称对应一组 [x,y] 坐标".into());
            }
            let mut domain = GrayImage::new(width, height);
            for j in y..y + h {
                for i in x..x + w {
                    domain[(i, j)] = mask[(i, j)];
                }
            }
            Some((routes, domain))
        } else {
            None
        };
        let rgb = composite(&raw, bg);
        let alpha = raw.pixels().any(|p| p[3] != 255);
        let state = Comparison {
            raw,
            rgb,
            mask,
            alpha,
            region,
            samples,
            routes,
        };
        let mut report = json!({"size":[width,height],"region":region,"background":self.background,"samples":samples,"inputs":{
            "reference":self.reference,"current":self.source,"previous":self.previous,"mask":self.mask,"routes":self.routes
        }});
        report["inputs"]
            .as_object_mut()
            .unwrap()
            .retain(|_, v| !v.is_null());
        let mut panels = vec![("Reference", state.panel(&state.rgb))];
        let mut gpu = None;
        let mut prev = None;
        for (key, caption, path) in [
            ("previous", "Previous", self.previous.as_ref()),
            ("current", "Current", Some(&self.source)),
        ] {
            let Some(path) = path else { continue };
            let source = Source::read(path, &mut gpu).await?;
            if source.pixels.dimensions() != (width, height) {
                return Err("画稿或上轮稿与原图尺寸不同，请提供已对齐的原尺寸输入".into());
            }
            let rgb = composite(&source.pixels, bg);
            let current = key == "current";
            let mut heat = current.then(|| RgbImage::from_pixel(w, h, Rgb([101, 101, 101])));
            let mut data = state.metrics(&source.pixels, &rgb, heat.as_mut());
            panels.push((caption, state.panel(&rgb)));
            if let Some(img) = heat {
                panels.push(("Difference (4x)", img));
            }
            if self.ink {
                let (ink, overlay) = ink::ink_comparison(&state.rgb, &rgb, region, &state.mask)?;
                data["ink"] = ink;
                if current {
                    panels.push(("Ink evidence", overlay));
                }
            }
            if let Some((routes, domain)) = &state.routes {
                data["routes"] = numerical::measure_routes(&state.rgb, &rgb, routes, domain)?;
            }
            if let Some(elements) = source.stats {
                data["elements"] = elements;
            }
            report[key] = data;
            if !current {
                prev = Some((rgb, source.pixels));
            } else if let Some(previous) = prev.as_ref() {
                report["edit"] = edit(previous, &rgb, &source.pixels, &state.mask, region);
                if report["previous"].get("elements").is_some()
                    && report["current"].get("elements").is_some()
                {
                    report["element_change"] = elements::changes(
                        &report["previous"]["elements"],
                        &report["current"]["elements"],
                    );
                }
            }
        }
        let column = w.max(104) + 8;
        let mut board = RgbImage::from_pixel(
            panels.len() as u32 * column + 8,
            h + 32,
            Rgb([247, 245, 239]),
        );
        for (index, (label, im)) in panels.into_iter().enumerate() {
            let left = 8 + index as u32 * column;
            text::caption(&mut board, left, 3, label)?;
            image::imageops::replace(&mut board, &im, left as i64, 24);
        }
        let report_text = serde_json::to_string_pretty(&report).map_err(|e| e.to_string())? + "\n";
        save(&review, &board)?;
        atomic(&metrics, report_text.as_bytes())?;
        println!(
            "{}",
            json!({"review":review,"metrics":metrics,"region":region,"rgb_mae":report["current"]["rgb_mae"]})
        );
        Ok(())
    }
}
