//! Images read by `fs_read`, sent to the model as images (vision) instead of
//! the "binary file" error. Large pictures are scaled down like pasted ones
//! (`frontend/src/lib/images.ts`, longest side ≤ 1568 px).

use anyhow::{bail, Context, Result};
use base64::Engine;
use image::{GenericImageView, ImageFormat};
use jcode_common::ImageAttachment;
use std::io::Cursor;

/// Longest side sent to the model.
pub const MAX_SIDE: u32 = 1568;
/// Files kept as they are when this small and within [`MAX_SIDE`].
const KEEP_BYTES: usize = 1_500_000;

/// MIME type for an image path the model can look at, by extension.
pub fn image_mime(path: &str) -> Option<&'static str> {
    let ext = std::path::Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => return None,
    })
}

/// A prepared image: what goes to the model and a note for the tool result.
pub struct Prepared {
    pub image: ImageAttachment,
    pub width: u32,
    pub height: u32,
    /// Original size when the picture was scaled down.
    pub scaled_from: Option<(u32, u32)>,
}

pub fn prepare(bytes: &[u8], mime: &str) -> Result<Prepared> {
    let format = match mime {
        "image/png" => ImageFormat::Png,
        "image/jpeg" => ImageFormat::Jpeg,
        "image/gif" => ImageFormat::Gif,
        "image/webp" => ImageFormat::WebP,
        other => bail!("unsupported image type {other}"),
    };
    let img = image::load_from_memory_with_format(bytes, format).context("the image could not be decoded")?;
    let (w, h) = img.dimensions();
    if w == 0 || h == 0 {
        bail!("the image is empty");
    }
    // Small enough already: send the file itself (GIFs keep their format
    // only then; the first frame is what decoders give anyway).
    if w.max(h) <= MAX_SIDE && bytes.len() <= KEEP_BYTES {
        return Ok(Prepared {
            image: ImageAttachment { mime: mime.to_string(), data: b64(bytes) },
            width: w,
            height: h,
            scaled_from: None,
        });
    }
    let img = if w.max(h) > MAX_SIDE { img.resize(MAX_SIDE, MAX_SIDE, image::imageops::FilterType::Triangle) } else { img };
    let (nw, nh) = img.dimensions();
    let mut out = Vec::new();
    // Transparency needs PNG; everything else goes out as JPEG (smaller).
    let mime = if img.color().has_alpha() {
        img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png)?;
        "image/png"
    } else {
        let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
        let mut enc = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, 85);
        enc.encode_image(&rgb)?;
        "image/jpeg"
    };
    Ok(Prepared {
        image: ImageAttachment { mime: mime.into(), data: b64(&out) },
        width: nw,
        height: nh,
        scaled_from: ((nw, nh) != (w, h)).then_some((w, h)),
    })
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(w: u32, h: u32, alpha: bool) -> Vec<u8> {
        let mut out = Vec::new();
        let img = if alpha {
            image::DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(w, h, image::Rgba([10, 20, 30, 128])))
        } else {
            image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(w, h, |x, y| image::Rgb([(x % 256) as u8, (y % 256) as u8, 7])))
        };
        img.write_to(&mut Cursor::new(&mut out), ImageFormat::Png).unwrap();
        out
    }

    #[test]
    fn mime_by_extension() {
        assert_eq!(image_mime("a/B.PNG"), Some("image/png"));
        assert_eq!(image_mime("x.jpeg"), Some("image/jpeg"));
        assert_eq!(image_mime("x.svg"), None);
        assert_eq!(image_mime("noext"), None);
    }

    #[test]
    fn small_images_pass_unchanged_and_large_ones_shrink() {
        let small = png(40, 20, false);
        let p = prepare(&small, "image/png").unwrap();
        assert_eq!((p.width, p.height, p.scaled_from), (40, 20, None));
        assert_eq!(p.image.data, b64(&small));

        let big = png(3000, 1500, false);
        let p = prepare(&big, "image/png").unwrap();
        assert_eq!((p.width, p.height), (1568, 784));
        assert_eq!(p.scaled_from, Some((3000, 1500)));
        assert_eq!(p.image.mime, "image/jpeg");

        let clear = prepare(&png(2000, 100, true), "image/png").unwrap();
        assert_eq!(clear.image.mime, "image/png");
        assert!(prepare(b"not an image", "image/png").is_err());
    }
}
