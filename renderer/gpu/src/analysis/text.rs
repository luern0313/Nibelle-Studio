//! Small glyph sets shared by guide coordinates, diagnostic IDs and review headings.
//! Font provenance and notices are in FONT-LICENSES.txt.
use freetype_sys as ft;
use image::{ImageBuffer, Pixel, RgbImage, RgbaImage};
use std::{
    collections::HashMap,
    env, fs,
    path::{Path, PathBuf},
    ptr::null_mut,
    sync::OnceLock,
};

const DEFAULT: &[u8] = include_bytes!("Aileron-Regular.subset.ttf");
const HEADINGS: [(&str, &str); 5] = [
    ("Reference", "原图"),
    ("Previous", "上轮稿"),
    ("Current", "当前稿"),
    ("Difference (4x)", "差异（放大 4 倍）"),
    ("Ink evidence", "墨迹复核"),
];

struct Stamp {
    left: i32,
    top: i32,
    width: usize,
    pixels: Vec<u8>,
}

struct Letter {
    advance: i32,
    fill: Stamp,
    stroke: Option<Stamp>,
}

struct Font {
    letters: HashMap<char, Letter>,
    ascent: i32,
}

// Only copied coverage values are shared. FreeType objects live for one load,
// and the borrowed font bytes stay in memory until after FT_Done_Face.
struct Rasterizer {
    library: ft::FT_Library,
    face: ft::FT_Face,
    stroker: ft::FT_Stroker,
}

impl Drop for Rasterizer {
    fn drop(&mut self) {
        unsafe {
            if !self.stroker.is_null() {
                ft::FT_Stroker_Done(self.stroker);
            }
            if !self.face.is_null() {
                ft::FT_Done_Face(self.face);
            }
            if !self.library.is_null() {
                ft::FT_Done_FreeType(self.library);
            }
        }
    }
}

fn check(error: ft::FT_Error) -> Result<(), String> {
    if error == 0 {
        Ok(())
    } else {
        Err(format!("文字栅格化失败，FreeType 错误 {error}"))
    }
}

impl Stamp {
    // The caller keeps the slot or bitmap glyph alive for the whole copy.
    unsafe fn copy(b: &ft::FT_Bitmap, left: i32, top: i32) -> Result<Self, String> {
        let (width, height) = (b.width as usize, b.rows as usize);
        let mut pixels = Vec::new();
        if width != 0 && height != 0 {
            let bits = match b.pixel_mode as u32 {
                ft::FT_PIXEL_MODE_GRAY => 8,
                ft::FT_PIXEL_MODE_GRAY4 => 4,
                ft::FT_PIXEL_MODE_GRAY2 => 2,
                ft::FT_PIXEL_MODE_MONO => 1,
                _ => return Err("不支持此字形位图格式".into()),
            };
            let stride = (width * bits).div_ceil(8);
            if b.buffer.is_null() || stride > b.pitch.unsigned_abs() as usize {
                return Err("字形位图数据不完整".into());
            }
            pixels
                .try_reserve_exact(width * height)
                .map_err(|e| e.to_string())?;
            for row in 0..height {
                let src = std::slice::from_raw_parts(
                    b.buffer.offset(row as isize * b.pitch as isize),
                    stride,
                );
                if bits == 8 {
                    pixels.extend_from_slice(src);
                } else {
                    let levels = ((1u16 << bits) - 1) as u8;
                    for x in 0..width {
                        let bit = x * bits;
                        let value = (src[bit / 8] >> (8 - bits - bit % 8)) & levels;
                        pixels.push(value * (255 / levels));
                    }
                }
            }
        }
        Ok(Self {
            left,
            top,
            width,
            pixels,
        })
    }
}

impl Rasterizer {
    fn letter(&self, index: u32) -> Result<Letter, String> {
        unsafe {
            check(ft::FT_Load_Glyph(self.face, index, ft::FT_LOAD_RENDER))?;
            let slot = &*(*self.face).glyph;
            let advance = (slot.metrics.horiAdvance / 64) as i32;
            let fill = Stamp::copy(&slot.bitmap, slot.bitmap_left, slot.bitmap_top)?;
            let stroke = if self.stroker.is_null() {
                None
            } else {
                check(ft::FT_Load_Glyph(self.face, index, ft::FT_LOAD_NO_BITMAP))?;
                let mut glyph = null_mut();
                check(ft::FT_Get_Glyph((*self.face).glyph, &mut glyph))?;
                // FreeType replaces the handle on success and retains it on failure.
                let result = (|| {
                    check(ft::FT_Glyph_StrokeBorder(&mut glyph, self.stroker, 0, 1))?;
                    check(ft::FT_Glyph_To_Bitmap(
                        &mut glyph,
                        ft::FT_RENDER_MODE_NORMAL,
                        null_mut(),
                        1,
                    ))?;
                    let bitmap = &*(glyph as ft::FT_BitmapGlyph);
                    Stamp::copy(&bitmap.bitmap, bitmap.left, bitmap.top)
                })();
                ft::FT_Done_Glyph(glyph);
                Some(result?)
            };
            Ok(Letter {
                advance,
                fill,
                stroke,
            })
        }
    }
}

impl Font {
    fn load(data: &[u8], headings: bool) -> Result<Self, String> {
        let mut raster = Rasterizer {
            library: null_mut(),
            face: null_mut(),
            stroker: null_mut(),
        };
        let mut letters = HashMap::new();
        unsafe {
            check(ft::FT_Init_FreeType(&mut raster.library))?;
            let size = data.len().try_into().map_err(|_| "字体文件过大")?;
            check(ft::FT_New_Memory_Face(
                raster.library,
                data.as_ptr(),
                size,
                0,
                &mut raster.face,
            ))?;
            let face = raster.face;
            check(ft::FT_Set_Pixel_Sizes(
                face,
                0,
                if headings { 14 } else { 10 },
            ))?;
            if headings {
                for c in HEADINGS.iter().flat_map(|(_, s)| s.chars()) {
                    if let std::collections::hash_map::Entry::Vacant(entry) = letters.entry(c) {
                        entry.insert(raster.letter(ft::FT_Get_Char_Index(face, c as _))?);
                    }
                }
            } else {
                check(ft::FT_Stroker_New(raster.library, &mut raster.stroker))?;
                ft::FT_Stroker_Set(
                    raster.stroker,
                    64,
                    ft::FT_STROKER_LINECAP_ROUND,
                    ft::FT_STROKER_LINEJOIN_ROUND,
                    0,
                );
                letters.insert('\0', raster.letter(0)?);
                let mut index = 0;
                let mut code = ft::FT_Get_First_Char(face, &mut index);
                while index != 0 {
                    if let Some(c) = char::from_u32(code as u32) {
                        letters.insert(c, raster.letter(index)?);
                    }
                    code = ft::FT_Get_Next_Char(face, code, &mut index);
                }
            }
            let ascent = ((*(*face).size).metrics.ascender / 64) as i32;
            Ok(Self { letters, ascent })
        }
    }
}

fn default_font() -> Result<&'static Font, String> {
    static FONT: OnceLock<Result<Font, String>> = OnceLock::new();
    FONT.get_or_init(|| Font::load(DEFAULT, false))
        .as_ref()
        .map_err(Clone::clone)
}

#[cfg(windows)]
fn font_dirs() -> Vec<PathBuf> {
    env::var_os("WINDIR")
        .map(|d| PathBuf::from(d).join("fonts"))
        .into_iter()
        .collect()
}

#[cfg(target_os = "macos")]
fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![
        PathBuf::from("/Library/Fonts"),
        PathBuf::from("/System/Library/Fonts"),
    ];
    if let Some(home) = env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join("Library/Fonts"));
    }
    dirs
}

#[cfg(not(any(windows, target_os = "macos")))]
fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let data = env::var_os("XDG_DATA_HOME")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|v| PathBuf::from(v).join(".local/share")));
    if let Some(home) = data {
        dirs.push(home.join("fonts"));
    }
    let system = env::var_os("XDG_DATA_DIRS")
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    dirs.extend(env::split_paths(&system).map(|p| p.join("fonts")));
    dirs
}

fn locate(directory: &Path, filename: &str) -> Option<PathBuf> {
    let mut children = Vec::new();
    for entry in fs::read_dir(directory).ok()?.flatten() {
        if entry.file_name() == filename {
            return Some(entry.path());
        }
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            children.push(entry.path());
        }
    }
    children.into_iter().find_map(|p| locate(&p, filename))
}

fn system_font() -> Option<Font> {
    let dirs = font_dirs();
    let load = |path: &Path| Font::load(&fs::read(path).ok()?, true).ok();
    for name in ["msyh.ttc", "NotoSansCJK-Regular.ttc", "PingFang.ttc"] {
        if let Some(path) = dirs.iter().find_map(|p| locate(p, name)) {
            if let Some(font) = load(&path) {
                return Some(font);
            }
        }
    }
    None
}

fn blend(old: u8, new: u8, weight: u8) -> u8 {
    let a = weight as u32;
    ((old as u32 * (255 - a) + new as u32 * a + 127) / 255) as u8
}

// Pillow positions the mask relative to the unshifted text box, then
// advances the pen in 26.6 units. Negative starts can clip the first row.
fn draw<P: Pixel<Subpixel = u8>>(
    canvas: &mut ImageBuffer<P, Vec<u8>>,
    font: &Font,
    x: f64,
    y: f64,
    text: &str,
    outline: Option<[u8; 3]>,
) {
    let positioned = || {
        let mut pen = 0i64;
        text.chars().map(move |c| {
            let letter = font.letters.get(&c).unwrap_or_else(|| &font.letters[&'\0']);
            let start = pen;
            pen += letter.advance as i64;
            (start, letter)
        })
    };
    let (mut xmin, mut xmax, mut ymin, mut ymax) = (0, 0, 0, 0);
    for (pen, letter) in positioned() {
        let s = &letter.fill;
        let left = pen + s.left as i64;
        xmin = xmin.min(left);
        xmax = xmax.max((pen + letter.advance as i64).max(left + s.width as i64));
        let top = s.top as i64;
        ymax = ymax.max(top);
        ymin = ymin.min(top - (s.pixels.len() / s.width.max(1)) as i64);
    }
    let stroke = i64::from(outline.is_some());
    let base = y as i64 + font.ascent as i64;
    let origin_x = x as i64 + xmin - stroke;
    let origin_y = base - ymax - stroke;
    let left = origin_x.max(0);
    let top = origin_y.max(0);
    let right = (x.ceil() as i64 + xmax + stroke).min(canvas.width() as i64);
    let bottom = (y.ceil() as i64 + font.ascent as i64 - ymin + stroke).min(canvas.height() as i64);
    if right <= left || bottom <= top {
        return;
    }
    let pixel = |v: f32| (((64. * v).round() as i64) + 32) >> 6;
    let x = origin_x + pixel((stroke - xmin) as f32 + x.fract() as f32);
    let baseline = origin_y - pixel((-stroke - ymax) as f32 - y.fract() as f32);
    let width = (right - left) as usize;
    // Merge overlapping glyphs before blending the entire mask onto the image.
    let mut mask = vec![0u8; width * (bottom - top) as usize];
    for (pen, letter) in positioned() {
        let stamp = if outline.is_some() {
            letter.stroke.as_ref().unwrap()
        } else {
            &letter.fill
        };
        let px = x + pen + stamp.left as i64;
        let py = baseline - stamp.top as i64;
        let from = left.max(px);
        let to = right.min(px + stamp.width as i64);
        if from >= to {
            continue;
        }
        for (row, src) in stamp.pixels.chunks_exact(stamp.width).enumerate() {
            let cy = py + row as i64;
            if cy < top || cy >= bottom {
                continue;
            }
            let start = (cy - top) as usize * width + (from - left) as usize;
            for (dst, &coverage) in mask[start..]
                .iter_mut()
                .zip(&src[(from - px) as usize..(to - px) as usize])
            {
                *dst = blend(*dst, 255, coverage);
            }
        }
    }
    let color = outline.unwrap_or(if P::CHANNEL_COUNT == 4 {
        [255; 3]
    } else {
        [66, 56, 47]
    });
    for (i, a) in mask.into_iter().enumerate().filter(|(_, a)| *a != 0) {
        let channels = canvas
            .get_pixel_mut(
                left as u32 + (i % width) as u32,
                top as u32 + (i / width) as u32,
            )
            .channels_mut();
        let weight = if channels.get(3) == Some(&0) { 255 } else { a };
        for (channel, ink) in channels.iter_mut().zip(color) {
            *channel = blend(*channel, ink, weight);
        }
        if let Some(alpha) = channels.get_mut(3) {
            *alpha = blend(*alpha, 255, a);
        }
    }
}

fn outlined(
    canvas: &mut RgbaImage,
    x: f64,
    y: f64,
    text: &str,
    color: [u8; 3],
) -> Result<(), String> {
    let font = default_font()?;
    draw(canvas, font, x, y, text, Some(color));
    draw(canvas, font, x, y, text, None);
    Ok(())
}

pub(super) fn grid_label(canvas: &mut RgbaImage, x: u32, y: u32, text: &str) -> Result<(), String> {
    outlined(canvas, x.into(), y.into(), text, [37, 49, 54])
}

pub(super) fn grid_width(text: &str) -> u32 {
    // The bundled face has tabular digits with a hinted advance of 6 px at 10 px.
    text.len() as u32 * 6
}

pub(super) fn stroke_id(canvas: &mut RgbaImage, x: f64, y: f64, text: &str) -> Result<(), String> {
    for (row, line) in text.split('\n').enumerate() {
        outlined(canvas, x, y + row as f64 * 16., line, [51; 3])?;
    }
    Ok(())
}

pub(super) fn caption(canvas: &mut RgbImage, x: u32, y: u32, label: &str) -> Result<(), String> {
    static SYSTEM: OnceLock<Option<Font>> = OnceLock::new();
    let heading = HEADINGS.iter().find(|(english, _)| *english == label);
    let (font, text) = match (heading, SYSTEM.get_or_init(system_font)) {
        (Some((_, chinese)), Some(font)) => (font, *chinese),
        _ => (default_font()?, label),
    };
    draw(canvas, font, x.into(), y.into(), text, None);
    Ok(())
}
