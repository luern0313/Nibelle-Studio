//! Decode the first frame into straight RGBA8, in the reference camera orientation.
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Rgba, RgbaImage};
use std::{fs, io::Cursor, path::Path};
type DecodeResult<T> = Result<T, Box<dyn std::error::Error>>;

pub(super) fn read(path: &Path) -> super::Result<RgbaImage> {
    let data = fs::read(path).map_err(|e| format!("{}: {e}", path.display()))?;
    decode(&data).map_err(|e| format!("无法读取图片 {}: {e}", path.display()))
}

fn decode(data: &[u8]) -> DecodeResult<RgbaImage> {
    hayro_jpeg2000::integration::register_decoding_hook();
    if data.get(4..8) == Some(b"ftyp")
        && data
            .get(8..12)
            .is_some_and(|b| b == b"avif" || b == b"avis")
    {
        return avif(data);
    }
    let reader = ImageReader::new(Cursor::new(data)).with_guessed_format()?;
    let is_png = reader.format() == Some(ImageFormat::Png);
    let mut d = reader.into_decoder()?;
    let o = d.orientation()?;
    let mut im = DynamicImage::from_decoder(d)?;
    im.apply_orientation(o);
    // Pillow clamps I;16 samples but keeps the high byte of each RGB, LA or RGBA channel.
    let high = |v: u16| (v >> 8) as u8;
    let (w, h) = (im.width(), im.height());
    Ok(match im {
        DynamicImage::ImageLuma16(gray) => RgbaImage::from_fn(w, h, |x, y| {
            let v = gray[(x, y)][0].min(255) as u8;
            Rgba([v, v, v, 255])
        }),
        DynamicImage::ImageRgb16(rgb) if is_png => RgbaImage::from_fn(w, h, |x, y| {
            let [r, g, b] = rgb[(x, y)].0.map(high);
            Rgba([r, g, b, 255])
        }),
        DynamicImage::ImageRgba16(rgba) if is_png => {
            let key = png16_transparency(data)?;
            RgbaImage::from_fn(w, h, |x, y| {
                let [r, g, b, a] = rgba[(x, y)].0.map(high);
                let alpha = key.map_or(a, |k| if [r, g, b] == k { 0 } else { 255 });
                Rgba([r, g, b, alpha])
            })
        }
        DynamicImage::ImageLumaA16(la) if is_png => {
            let key = png16_transparency(data)?;
            RgbaImage::from_fn(w, h, |x, y| {
                let [l, a] = la[(x, y)].0;
                let (v, alpha) = if let Some([k, _, _]) = key {
                    let v = l.min(255) as u8;
                    (v, if v == k { 0 } else { 255 })
                } else {
                    (high(l), high(a))
                };
                Rgba([v, v, v, alpha])
            })
        }
        _ => im.into_rgba8(),
    })
}

fn png16_transparency(data: &[u8]) -> DecodeResult<Option<[u8; 3]>> {
    // Only grayscale and RGB (IHDR color types 0 and 2) can have expanded tRNS here.
    if !matches!(data.get(25), Some(0 | 2)) {
        return Ok(None);
    }
    // image expands tRNS at 16 bits. Pillow compares the converted pixel to
    // the low byte of each key component, so recover the key from the header.
    let mut decoder = png::Decoder::new(data);
    decoder.set_ignore_text_chunk(true);
    decoder.set_ignore_iccp_chunk(true);
    Ok(match decoder.read_info()?.info().trns.as_deref() {
        Some([_, l]) => Some([*l; 3]),
        Some([_, r, _, g, _, b]) => Some([*r, *g, *b]),
        _ => None,
    })
}

fn avif(data: &[u8]) -> DecodeResult<RgbaImage> {
    let a = av1oxide::avif::decode(data)?;
    let color = a.color();
    let w = a.width() as usize;
    let h = a.height() as usize;
    // Reproduce the 8-bit full-range BT.601 conversion used by the original
    // decoder. The final horizontal and vertical taps differ for odd sizes.
    if !color.full_range
        || !matches!(color.matrix_coefficients, 2 | 6 | 5)
        || a.y_plane_u8().is_none()
        || a.premultiplied_alpha()
    {
        let mut pixels = RgbaImage::new(a.width(), a.height());
        a.write_rgba8_straight_into(pixels.as_mut())?;
        return Ok(pixels);
    }
    let ys = a.y_plane_u8().ok_or("AVIF luma")?;
    let al = a.alpha_plane_u8();
    let us = a.u_plane_u8().unwrap_or_default();
    let vs = a.v_plane_u8().unwrap_or_default();
    let (cw, ch) = a.chroma_dimensions();
    let (cw, ch) = (cw as usize, ch as usize);
    fn taps(i: usize, size: usize, csize: usize, horizontal: bool) -> (usize, usize) {
        if size == csize {
            return (i, i);
        }
        let mid = i / 2;
        let neighbor = if i == 0 || horizontal && i + 1 == size {
            mid
        } else if i % 2 == 0 {
            mid - 1
        } else {
            (mid + 1).min(csize - 1)
        };
        (mid, neighbor)
    }
    let channel = |v: i32| (v >> 6).clamp(0, 255) as u8;
    Ok(RgbaImage::from_fn(w as u32, h as u32, |x, y| {
        let (x, y) = (x as usize, y as usize);
        let pixel = y * w + x;
        let l = ((ys[pixel] as i32 * 257 * 16320) >> 16) + 32;
        let chroma = |p: &[u8]| {
            if p.is_empty() {
                return 0;
            }
            let (i, j) = taps(x, w, cw, true);
            let (k, m) = taps(y, h, ch, false);
            let row = |r: usize| 3 * p[r * cw + i] as i32 + p[r * cw + j] as i32;
            ((3 * row(k) + row(m) + 8) >> 4) - 128
        };
        let u = chroma(us);
        let v = chroma(vs);
        Rgba([
            channel(l + 90 * v),
            channel(l - 22 * u - 46 * v),
            channel(l + 113 * u),
            al.map_or(255, |p| p[pixel]),
        ])
    }))
}
