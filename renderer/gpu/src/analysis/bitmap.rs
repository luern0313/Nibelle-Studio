use super::Result;
use image::{ImageBuffer, Pixel, Rgba};
use std::{fs, path::Path};

pub(super) fn save<P: Pixel<Subpixel = u8>>(
    path: &Path,
    im: &ImageBuffer<P, Vec<u8>>,
) -> Result<()> {
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut temp = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    {
        let mut encoder = png::Encoder::new(temp.as_file_mut(), im.width(), im.height());
        encoder.set_color(if P::CHANNEL_COUNT == 3 {
            png::ColorType::Rgb
        } else {
            png::ColorType::Rgba
        });
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer
            .write_image_data(im.as_raw())
            .map_err(|e| e.to_string())?;
        writer.finish().map_err(|e| e.to_string())?;
    }
    temp.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn gray(Rgba([r, g, b, _]): Rgba<u8>) -> u8 {
    ((19595 * r as u32 + 38470 * g as u32 + 7471 * b as u32 + 32768) >> 16) as u8
}

pub(super) fn flatten(src: Rgba<u8>, base: [u8; 3]) -> [u8; 3] {
    let a = src[3] as u32;
    std::array::from_fn(|i| ((src[i] as u32 * a + base[i] as u32 * (255 - a) + 127) / 255) as u8)
}

pub(super) fn white(src: Rgba<u8>) -> Rgba<u8> {
    let [r, g, b] = flatten(src, [255; 3]);
    Rgba([r, g, b, 255])
}

// Straight alpha with seven guard bits, matching the original guide compositor.
pub(super) fn over(back: Rgba<u8>, front: Rgba<u8>) -> Rgba<u8> {
    let a = front[3] as u32;
    if a == 0 {
        return back;
    }
    if a == 255 || back[3] == 0 {
        return front;
    }
    let alpha = 255 * a + back[3] as u32 * (255 - a);
    let k = 255 * 255 * 128 * a / alpha;
    let mut out = Rgba([0, 0, 0, ((alpha + 127) / 255) as u8]);
    for i in 0..3 {
        let s = front[i] as u32 * k + back[i] as u32 * (255 * 128 - k) + 128 * 128;
        out[i] = ((s + (s >> 8)) >> 15) as u8;
    }
    out
}
