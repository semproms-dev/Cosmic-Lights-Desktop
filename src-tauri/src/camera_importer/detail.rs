use super::{CameraFileInfo, CameraSelection};
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{ImageDecoder, ImageReader, codecs::jpeg::JpegEncoder, metadata::Orientation};
use serde::Serialize;
use std::io::Cursor;

pub(super) const MAX_DETAIL_BYTES: u64 = 256 * 1024 * 1024;
const DETAIL_EDGE: u32 = 4096;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraDetail {
    data_url: String,
    width: u32,
    height: u32,
    source: &'static str,
}

#[cfg(unix)]
pub(super) fn load(
    device: &CameraSelection,
    image: &CameraFileInfo,
) -> Result<CameraDetail, String> {
    let temporary = DetailFile::new()?;
    let camera = super::gphoto::Camera::open(device)?;
    super::validate_camera(device)?;
    camera.download_detail(image, &temporary.file)?;
    drop(camera);
    temporary
        .file
        .sync_all()
        .map_err(|error| error.to_string())?;
    // SAFETY: This private file has no other writers; the native download's
    // file object has been dropped and the mapping dies before cleanup.
    let bytes = unsafe { memmap2::MmapOptions::new().map(&temporary.file) }
        .map_err(|error| error.to_string())?;
    let jpeg = image
        .name
        .rsplit('.')
        .next()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("jpg") || ext.eq_ignore_ascii_case("jpeg"));
    if jpeg {
        encode(&bytes, None, "jpeg")
    } else {
        let (preview, orientation) =
            crate::photo_preview::camera_detail_jpeg(&bytes, std::path::Path::new(&image.name))
                .ok_or("This RAW has no usable embedded JPEG for detail inspection")?;
        encode(&preview, orientation, "embeddedRaw")
    }
}

#[cfg(not(unix))]
pub(super) fn load(_: &CameraSelection, _: &CameraFileInfo) -> Result<CameraDetail, String> {
    Err("Camera detail currently requires Linux/macOS with libgphoto2 installed".into())
}

fn encode(
    bytes: &[u8],
    orientation: Option<u32>,
    source: &'static str,
) -> Result<CameraDetail, String> {
    let mut reader = ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Jpeg);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(12000);
    limits.max_image_height = Some(12000);
    limits.max_alloc = Some(384 * 1024 * 1024);
    reader.limits(limits);
    let mut decoder = reader.into_decoder().map_err(|error| error.to_string())?;
    let orientation = orientation
        .and_then(|value| u8::try_from(value).ok())
        .and_then(Orientation::from_exif)
        .unwrap_or(decoder.orientation().map_err(|error| error.to_string())?);
    let mut image =
        image::DynamicImage::from_decoder(decoder).map_err(|error| error.to_string())?;
    image.apply_orientation(orientation);
    let image = if image.width() > DETAIL_EDGE || image.height() > DETAIL_EDGE {
        image.resize(
            DETAIL_EDGE,
            DETAIL_EDGE,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        image
    };
    let mut jpeg = Vec::new();
    JpegEncoder::new_with_quality(&mut jpeg, 95)
        .encode_image(&image)
        .map_err(|error| error.to_string())?;
    Ok(CameraDetail {
        data_url: format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)),
        width: image.width(),
        height: image.height(),
        source,
    })
}

#[cfg(unix)]
struct DetailFile {
    file: std::fs::File,
    path: std::path::PathBuf,
    directory: std::path::PathBuf,
}

#[cfg(unix)]
impl DetailFile {
    fn new() -> Result<Self, String> {
        use std::{
            fs,
            os::unix::fs::DirBuilderExt,
            sync::atomic::{AtomicU64, Ordering},
            time::{SystemTime, UNIX_EPOCH},
        };
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|error| error.to_string())?
            .as_nanos();
        let directory = std::env::temp_dir().join(format!(
            "cosmic-camera-detail-{}-{timestamp}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&directory)
            .map_err(|error| error.to_string())?;
        let path = directory.join("original.part");
        match fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(file) => Ok(Self {
                file,
                path,
                directory,
            }),
            Err(error) => {
                let _ = fs::remove_dir(&directory);
                Err(error.to_string())
            }
        }
    }
}

#[cfg(unix)]
impl Drop for DetailFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
        let _ = std::fs::remove_dir(&self.directory);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn high_detail_retains_source_resolution_and_reports_dimensions() {
        let image = image::DynamicImage::new_rgb8(1600, 1000);
        let mut bytes = Vec::new();
        JpegEncoder::new_with_quality(&mut bytes, 95)
            .encode_image(&image)
            .unwrap();
        let detail = encode(&bytes, Some(6), "embeddedRaw").unwrap();
        assert_eq!(
            (detail.width, detail.height, detail.source),
            (1000, 1600, "embeddedRaw")
        );
        assert!(detail.data_url.starts_with("data:image/jpeg;base64,"));
        assert!(encode(b"invalid", None, "jpeg").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn private_detail_files_are_removed_on_error_or_completion() {
        let temporary = DetailFile::new().unwrap();
        let directory = temporary.directory.clone();
        assert!(temporary.path.is_file());
        drop(temporary);
        assert!(!directory.exists());
    }
}
