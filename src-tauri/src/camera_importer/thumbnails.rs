use super::{CameraFileInfo, CameraSelection, supported_photo, validate_component};
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageDecoder, ImageReader, codecs::jpeg::JpegEncoder};
use serde::Serialize;
use std::io::Cursor;

const MAX_BATCH: usize = 4;
const DEFAULT_DIMENSION: u32 = 240;

pub(super) fn validate_dimension(dimension: Option<u32>) -> Result<u32, String> {
    let dimension = dimension.unwrap_or(DEFAULT_DIMENSION);
    if !(120..=1280).contains(&dimension) {
        return Err("Camera preview dimensions must be between 120 and 1280 pixels".into());
    }
    Ok(dimension)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraThumbnail {
    folder: String,
    name: String,
    data_url: Option<String>,
}

pub(super) fn validate_requests(images: &[CameraFileInfo]) -> Result<(), String> {
    if images.is_empty() || images.len() > MAX_BATCH {
        return Err("Request between one and four camera thumbnails at a time".into());
    }
    for image in images {
        validate_component(&image.name)?;
        if !supported_photo(&image.name) || !image.folder.starts_with('/') {
            return Err("Unsupported camera thumbnail request".into());
        }
        if image.folder != "/" {
            for component in image.folder[1..].split('/') {
                validate_component(component)?;
            }
        }
    }
    Ok(())
}

#[cfg(unix)]
pub(super) fn load(
    device: &CameraSelection,
    images: &[CameraFileInfo],
    max_dimension: u32,
) -> Result<Vec<CameraThumbnail>, String> {
    let camera = super::gphoto::Camera::open(device)?;
    super::validate_camera(device)?;
    Ok(images
        .iter()
        .map(|image| {
            let data_url = camera
                .preview(image)
                .ok()
                .and_then(|bytes| encode_thumbnail(&bytes, max_dimension));
            CameraThumbnail {
                folder: image.folder.clone(),
                name: image.name.clone(),
                data_url,
            }
        })
        .collect())
}

#[cfg(not(unix))]
pub(super) fn load(
    _: &CameraSelection,
    _: &[CameraFileInfo],
    _: u32,
) -> Result<Vec<CameraThumbnail>, String> {
    Err("Camera thumbnails currently require Linux/macOS with libgphoto2 installed".into())
}

fn encode_thumbnail(bytes: &[u8], max_dimension: u32) -> Option<String> {
    let mut reader = ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Jpeg);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().ok()?;
    let orientation = decoder.orientation().ok()?;
    let mut image = image::DynamicImage::from_decoder(decoder).ok()?;
    image.apply_orientation(orientation);
    let thumbnail = if image.width() > max_dimension || image.height() > max_dimension {
        image.thumbnail(max_dimension, max_dimension)
    } else {
        image
    };
    let mut encoded = Vec::new();
    JpegEncoder::new_with_quality(
        &mut encoded,
        if max_dimension > DEFAULT_DIMENSION {
            85
        } else {
            78
        },
    )
    .encode_image(&thumbnail)
    .ok()?;
    Some(format!(
        "data:image/jpeg;base64,{}",
        STANDARD.encode(encoded)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preview_is_reduced_and_returned_as_jpeg() {
        let image = image::DynamicImage::new_rgb8(640, 480);
        let mut bytes = Vec::new();
        JpegEncoder::new(&mut bytes).encode_image(&image).unwrap();
        let result = encode_thumbnail(&bytes, DEFAULT_DIMENSION).unwrap();
        let jpeg = STANDARD
            .decode(result.strip_prefix("data:image/jpeg;base64,").unwrap())
            .unwrap();
        let decoded = image::load_from_memory(&jpeg).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (240, 180));
        assert!(encode_thumbnail(b"invalid preview", DEFAULT_DIMENSION).is_none());
        let large = encode_thumbnail(&bytes, 1280).unwrap();
        let large = STANDARD
            .decode(large.strip_prefix("data:image/jpeg;base64,").unwrap())
            .unwrap();
        let decoded = image::load_from_memory(&large).unwrap();
        assert_eq!((decoded.width(), decoded.height()), (640, 480));
        assert_eq!(validate_dimension(None).unwrap(), 240);
        assert_eq!(validate_dimension(Some(1280)).unwrap(), 1280);
        assert!(validate_dimension(Some(0)).is_err());
        assert!(validate_dimension(Some(4096)).is_err());
    }

    #[test]
    fn rejects_large_batches_unsafe_folders_and_unsupported_objects() {
        let request = |folder: &str, name: &str| CameraFileInfo {
            folder: folder.into(),
            name: name.into(),
        };
        assert!(validate_requests(&[request("/store/DCIM", "IMG.CR3")]).is_ok());
        assert!(validate_requests(&[]).is_err());
        assert!(
            validate_requests(&(0..5).map(|_| request("/", "IMG.JPG")).collect::<Vec<_>>())
                .is_err()
        );
        for folder in [
            "../DCIM",
            "/../DCIM",
            "/DCIM//card",
            "/DCIM/",
            "/DCIM\\card",
        ] {
            assert!(validate_requests(&[request(folder, "IMG.JPG")]).is_err());
        }
        assert!(validate_requests(&[request("/", "video.MP4")]).is_err());
        assert!(validate_requests(&[request("/", "../IMG.JPG")]).is_err());
    }
}
