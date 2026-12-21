//! Offline image analysis. Only the native CLI links this module.
mod bitmap;
mod compare;
mod decode;
mod elements;
mod ink;
mod numerical;
mod reference;
mod text;

use crate::native::{open_gpu, validate_outputs};
use bitmap::{save, white};
use clap::{ArgAction, Args};
pub(crate) use compare::Compare;
use image::RgbaImage;
use nibelle_engine::{output::write_png, package::Artwork, Renderer, Scene};
pub(crate) use reference::Reference;
use serde_json::json;
use std::path::PathBuf;

type Result<T> = std::result::Result<T, String>;
type Rect = [u32; 4];

fn rounded(value: f64, digits: usize) -> f64 {
    // Match Python's decimal ties-to-even, including negative numbers.
    format!("{value:.digits$}")
        .parse()
        .expect("formatted finite value")
}

fn input(name: &str) -> Result<PathBuf> {
    let file = PathBuf::from(name);
    if !file.is_file() {
        return Err(format!("找不到文件 {name}"));
    }
    Ok(file)
}

fn area((w, h): (u32, u32), region: Option<Rect>) -> Result<Rect> {
    let [x, y, rw, rh] = region.unwrap_or([0, 0, w, h]);
    if rw == 0 || rh == 0 || x > w || y > h || rw > w - x || rh > h - y {
        return Err(format!("区域 [{x}, {y}, {rw}, {rh}] 超出原图 {w} × {h}"));
    }
    Ok([x, y, rw, rh])
}

fn rect(values: &[u32]) -> Option<Rect> {
    values.try_into().ok()
}

async fn render(gpu: &Renderer, scene: &Scene, r: Option<[u64; 4]>) -> Result<RgbaImage> {
    let window = scene.regions(&[r], 0, 1.)?.remove(0);
    let mut bytes = Vec::new();
    write_png(&mut bytes, scene, gpu, &Default::default(), &window, None).await?;
    image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map(|im| im.into_rgba8())
        .map_err(|e| e.to_string())
}

#[derive(Args)]
pub(crate) struct Diagnose {
    /// 与画稿原生尺寸一致的参考位图
    #[arg(value_parser = input)]
    reference: PathBuf,
    /// .nibl 或 .svg 画稿
    #[arg(value_parser = input)]
    source: PathBuf,
    /// 开放笔迹 ID，可重复指定
    #[arg(long, required = true, value_name = "ID")]
    stroke: Vec<String>,
    /// 只测量此全图区域内的笔段
    #[arg(long, action = ArgAction::Set, num_args = 4, value_names = ["X", "Y", "W", "H"])]
    region: Vec<u32>,
    /// 沿法线查找墨芯的半径，2–32 像素
    #[arg(long, default_value_t = 8)]
    radius: i64,
    /// 另存标有中心线和采信墨芯的 PNG
    #[arg(long)]
    overlay: Option<PathBuf>,
    /// 输出分段读数和裁片位置
    #[arg(long)]
    json: bool,
}
impl Diagnose {
    pub(crate) async fn run(self) -> Result<()> {
        if !(2..=32).contains(&self.radius) {
            return Err("--radius 应为 2–32 px".into());
        }
        validate_outputs(
            self.overlay.iter().map(PathBuf::as_path),
            &[&self.reference, &self.source],
        )?;
        let reference = decode::read(&self.reference)?;
        let region = rect(&self.region);
        area(reference.dimensions(), region)?;
        let mut ids = Vec::<String>::new();
        for id in self.stroke {
            if !ids.contains(&id) {
                ids.push(id)
            }
        }
        let scene = Artwork::open(&self.source)?.scene()?;
        let (meta, bounds) =
            scene.routes(&ids, region.map(|r| r.map(u64::from)), self.radius as u64)?;
        if scene.output_size(1.)? != [reference.width() as u64, reference.height() as u64] {
            return Err("画稿和参考图的原生尺寸不同".into());
        }
        let native = open_gpu().await?;
        let crop = render(&native, &scene, Some(bounds)).await?;
        let [x, y, w, h] = bounds.map(|n| n as u32);
        let mut plate = self.overlay.as_ref().map(|_| {
            RgbaImage::from_fn(w, h, |px, py| white(*reference.get_pixel(px + x, py + y)))
        });
        let strokes = numerical::diagnose(
            &reference,
            &crop,
            &meta,
            self.radius as usize,
            plate.as_mut(),
        )?;
        if let (Some(p), Some(image)) = (self.overlay, plate) {
            save(&p, &image)?;
        }
        if self.json {
            println!("{}", json!({"region":bounds,"strokes":strokes}));
        } else {
            for stroke in strokes.as_array().unwrap() {
                let mut parts = Vec::new();
                for s in stroke["sections"].as_array().unwrap() {
                    let reading = match (s["offset_px"].as_f64(), s["width_px"].as_f64()) {
                        (Some(dx), Some(w)) => format!("偏移 {dx:+.1} px，墨宽 {w:.1} px"),
                        _ => "证据不足".to_owned(),
                    };
                    parts.push(format!(
                        "{} {reading}（{}/{}）",
                        s["part"].as_str().unwrap(),
                        s["reliable"],
                        s["samples"]
                    ));
                }
                let d = &stroke["drift"];
                if !d.is_null() {
                    parts.push(format!(
                        "复核 {:.0}%–{:.0}% 的主弧，原图墨芯方向 Δx {:+.1}、Δy {:+.1} px",
                        100. * d["from"].as_f64().unwrap(),
                        100. * d["to"].as_f64().unwrap(),
                        d["dx_px"].as_f64().unwrap(),
                        d["dy_px"].as_f64().unwrap()
                    ));
                }
                println!("{}　{}", stroke["id"].as_str().unwrap(), parts.join(" / "));
            }
        }
        Ok(())
    }
}
