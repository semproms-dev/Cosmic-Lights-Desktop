use std::collections::hash_map::DefaultHasher;
use std::collections::{HashSet, VecDeque};
use std::fs::{self, File};
use std::hash::{Hash, Hasher};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};

use exif::{Context, Exif, In, Reader as ExifReader, Tag, Value};
use image::codecs::jpeg::JpegEncoder;
use image::{DynamicImage, ImageFormat};
use memmap2::MmapOptions;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

const MAX_PREVIEW_WORKERS: usize = 4;
const PREVIEW_EDGE: u32 = 640;
const PREVIEW_CACHE_VERSION: &str = "raw-preview-v4";
const CR3_PREVIEW_UUID: [u8; 16] = [
    0xea, 0xf4, 0x2b, 0x5e, 0x1c, 0x98, 0x4b, 0x88, 0xb9, 0xfb, 0xb7, 0xdc, 0x40, 0x6e, 0x4d, 0x16,
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PhotoMetadata {
    iso: f32,
    aperture: f32,
    shutter: f32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RawPhotoPreview {
    thumbnail_path: Option<String>,
    cache_hit: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CachedPreviewInfo {
    has_preview: bool,
}

struct PreviewWaiter {
    id: u64,
    path: PathBuf,
    priority: bool,
}

#[derive(Default)]
struct PreviewGate {
    active: usize,
    waiters: VecDeque<PreviewWaiter>,
}

static PREVIEW_GATE: OnceLock<(Mutex<PreviewGate>, Condvar)> = OnceLock::new();
static NEXT_ID: AtomicU64 = AtomicU64::new(1);

struct PreviewPermit;

impl Drop for PreviewPermit {
    fn drop(&mut self) {
        let (gate, changed) = preview_gate();
        let mut gate = gate
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        gate.active = gate.active.saturating_sub(1);
        changed.notify_all();
    }
}

fn preview_gate() -> &'static (Mutex<PreviewGate>, Condvar) {
    PREVIEW_GATE.get_or_init(|| (Mutex::new(PreviewGate::default()), Condvar::new()))
}

fn acquire_preview_slot(path: &Path, priority: bool) -> PreviewPermit {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    let (gate_lock, changed) = preview_gate();
    let mut gate = gate_lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    gate.waiters.push_back(PreviewWaiter {
        id,
        path: path.to_path_buf(),
        priority,
    });

    loop {
        let next_index = gate
            .waiters
            .iter()
            .position(|waiter| waiter.priority)
            .unwrap_or(0);
        if gate.active < MAX_PREVIEW_WORKERS
            && gate
                .waiters
                .get(next_index)
                .is_some_and(|waiter| waiter.id == id)
        {
            gate.waiters.remove(next_index);
            gate.active += 1;
            return PreviewPermit;
        }
        gate = changed
            .wait(gate)
            .unwrap_or_else(std::sync::PoisonError::into_inner);
    }
}

#[tauri::command]
pub fn prioritize_raw_photo_preview(photo_path: String) {
    let path = PathBuf::from(photo_path);
    let (gate_lock, changed) = preview_gate();
    let mut gate = gate_lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    for waiter in &mut gate.waiters {
        if waiter.path == path {
            waiter.priority = true;
        }
    }
    changed.notify_all();
}

/// Move pending work for the current strip viewport ahead of stale requests.
#[tauri::command]
pub fn prioritize_raw_photo_previews(photo_paths: Vec<String>) {
    let priority_paths: HashSet<PathBuf> = photo_paths.into_iter().map(PathBuf::from).collect();
    let (gate_lock, changed) = preview_gate();
    let mut gate = gate_lock
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    for waiter in &mut gate.waiters {
        waiter.priority = priority_paths.contains(&waiter.path);
    }
    changed.notify_all();
}

#[tauri::command]
pub async fn get_raw_photo_preview(
    app: AppHandle,
    photo_path: String,
    priority: bool,
) -> Result<RawPhotoPreview, String> {
    tauri::async_runtime::spawn_blocking(move || {
        load_or_create_preview(&app, &photo_path, priority)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_raw_photo_metadata(
    app: AppHandle,
    photo_path: String,
    priority: bool,
) -> Result<Option<PhotoMetadata>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        load_raw_photo_metadata(&app, &photo_path, priority)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn load_or_create_preview(
    app: &AppHandle,
    photo_path: &str,
    priority: bool,
) -> Result<RawPhotoPreview, String> {
    let source_path = Path::new(photo_path)
        .canonicalize()
        .map_err(|error| format!("Could not resolve photo path: {error}"))?;
    if !app.fs_scope().is_allowed(&source_path) {
        return Err("The photo is outside the granted filesystem scope".to_string());
    }
    if !is_raw_path(&source_path) {
        return Err("A RAW photo path is required".to_string());
    }

    let source_metadata = fs::metadata(&source_path).map_err(|error| error.to_string())?;
    let modified_nanos = source_metadata
        .modified()
        .ok()
        .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |duration| duration.as_nanos());
    let cache_dir = preview_cache_dir(app)?;
    let cache_key = preview_cache_key(&source_path, source_metadata.len(), modified_nanos);
    let preview_path = cache_dir.join(format!("{cache_key}.jpg"));
    let info_path = cache_dir.join(format!("{cache_key}.json"));

    if let Some(cached) = read_cached_preview(&preview_path, &info_path) {
        return Ok(cached);
    }

    let _permit = acquire_preview_slot(&source_path, priority);
    if let Some(cached) = read_cached_preview(&preview_path, &info_path) {
        return Ok(cached);
    }

    let file = File::open(&source_path).map_err(|error| error.to_string())?;
    // Mapping keeps the CR3 in the OS file cache instead of copying the entire
    // 50+ MiB file through the WebView and into a separate WASM heap.
    let mapped = unsafe { MmapOptions::new().map(&file) }
        .map_err(|error| format!("Could not map RAW photo: {error}"))?;
    let preview_jpeg = extract_preview(&mapped, &source_path);

    if let Some(jpeg) = preview_jpeg {
        write_atomic(&preview_path, &jpeg)?;
    }
    let info = CachedPreviewInfo {
        has_preview: preview_path.exists(),
    };
    write_atomic(
        &info_path,
        &serde_json::to_vec(&info).map_err(|error| error.to_string())?,
    )?;

    Ok(RawPhotoPreview {
        thumbnail_path: info
            .has_preview
            .then(|| preview_path.to_string_lossy().into_owned()),
        cache_hit: false,
    })
}

fn load_raw_photo_metadata(
    app: &AppHandle,
    photo_path: &str,
    priority: bool,
) -> Result<Option<PhotoMetadata>, String> {
    let source_path = Path::new(photo_path)
        .canonicalize()
        .map_err(|error| format!("Could not resolve photo path: {error}"))?;
    if !app.fs_scope().is_allowed(&source_path) {
        return Err("The photo is outside the granted filesystem scope".to_string());
    }
    if !is_raw_path(&source_path) {
        return Err("A RAW photo path is required".to_string());
    }

    let _permit = acquire_preview_slot(&source_path, priority);
    let file = File::open(&source_path).map_err(|error| error.to_string())?;
    let mapped = unsafe { MmapOptions::new().map(&file) }
        .map_err(|error| format!("Could not map RAW photo: {error}"))?;
    if is_cr3_path(&source_path) {
        let metadata = find_cr3_metadata(&mapped).or_else(|| {
            find_cr3_exif(&mapped)
                .or_else(|| read_container_exif(&mapped))
                .as_ref()
                .and_then(extract_photo_metadata)
        });
        return Ok(metadata);
    }
    let exif = read_container_exif(&mapped);
    Ok(exif.as_ref().and_then(extract_photo_metadata))
}

fn preview_cache_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let app_cache = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    let cache_dir = app_cache.join("raw-previews-v4");
    fs::create_dir_all(&cache_dir).map_err(|error| error.to_string())?;
    let cache_dir = cache_dir
        .canonicalize()
        .map_err(|error| error.to_string())?;
    app.asset_protocol_scope()
        .allow_directory(&cache_dir, false)
        .map_err(|error| error.to_string())?;
    Ok(cache_dir)
}

fn preview_cache_key(path: &Path, file_size: u64, modified_nanos: u128) -> String {
    let mut hasher = DefaultHasher::new();
    PREVIEW_CACHE_VERSION.hash(&mut hasher);
    path.to_string_lossy().hash(&mut hasher);
    file_size.hash(&mut hasher);
    modified_nanos.hash(&mut hasher);
    PREVIEW_EDGE.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

fn read_cached_preview(preview_path: &Path, info_path: &Path) -> Option<RawPhotoPreview> {
    let info: CachedPreviewInfo = serde_json::from_slice(&fs::read(info_path).ok()?).ok()?;
    let has_preview = info.has_preview && preview_path.is_file();
    Some(RawPhotoPreview {
        thumbnail_path: has_preview.then(|| preview_path.to_string_lossy().into_owned()),
        cache_hit: true,
    })
}

fn is_raw_path(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|extension| extension.to_str())
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("arw" | "cr2" | "cr3" | "dng" | "nef" | "orf" | "raf" | "rw2")
    )
}

fn extract_preview(bytes: &[u8], source_path: &Path) -> Option<Vec<u8>> {
    let exif = if is_cr3_path(source_path) {
        find_cr3_exif(bytes).or_else(|| read_container_exif(bytes))
    } else {
        read_container_exif(bytes)
    };
    let embedded_jpeg = exif
        .as_ref()
        .and_then(|exif| find_embedded_jpeg(exif, In::PRIMARY).map(|jpeg| (jpeg, In::PRIMARY)))
        .or_else(|| {
            exif.as_ref().and_then(|exif| {
                find_embedded_jpeg(exif, In::THUMBNAIL).map(|jpeg| (jpeg, In::THUMBNAIL))
            })
        })
        .or_else(|| find_cr3_preview_jpeg(bytes).map(|jpeg| (jpeg, In::PRIMARY)));
    let Some((jpeg, ifd)) = embedded_jpeg else {
        return None;
    };

    let Ok(image) = image::load_from_memory_with_format(jpeg, ImageFormat::Jpeg) else {
        return None;
    };
    let orientation = exif
        .as_ref()
        .and_then(|exif| exif.get_field(Tag::Orientation, ifd))
        .and_then(|field| field.value.get_uint(0))
        .unwrap_or(1);
    let image = apply_orientation(image, orientation);
    let image = image.thumbnail(PREVIEW_EDGE, PREVIEW_EDGE);
    let mut encoded = Cursor::new(Vec::new());
    let result = JpegEncoder::new_with_quality(&mut encoded, 82).encode_image(&image.to_rgb8());
    if result.is_err() {
        return None;
    }
    Some(encoded.into_inner())
}

/// Largest embedded JPEG for camera detail inspection. Keep filmstrip policy
/// unchanged; Canon CR3 PRVW must compete with the much smaller EXIF thumbnail.
pub(crate) fn camera_detail_jpeg(
    bytes: &[u8],
    source_path: &Path,
) -> Option<(Vec<u8>, Option<u32>)> {
    let exif = if is_cr3_path(source_path) {
        find_cr3_exif(bytes).or_else(|| read_container_exif(bytes))
    } else {
        read_container_exif(bytes)
    };
    let mut candidates = Vec::new();
    if let Some(exif) = &exif {
        for ifd in [In::PRIMARY, In::THUMBNAIL] {
            if let Some(jpeg) = find_embedded_jpeg(exif, ifd) {
                candidates.push((jpeg, ifd));
            }
        }
    }
    if let Some(jpeg) = find_cr3_preview_jpeg(bytes) {
        candidates.push((jpeg, In::PRIMARY));
    }
    let (jpeg, ifd) = candidates
        .into_iter()
        .filter_map(|(jpeg, ifd)| {
            let (width, height) =
                image::ImageReader::with_format(Cursor::new(jpeg), ImageFormat::Jpeg)
                    .into_dimensions()
                    .ok()?;
            Some((u64::from(width) * u64::from(height), jpeg, ifd))
        })
        .max_by_key(|(pixels, _, _)| *pixels)
        .map(|(_, jpeg, ifd)| (jpeg, ifd))?;
    let orientation = exif
        .as_ref()
        .and_then(|exif| exif.get_field(Tag::Orientation, ifd))
        .and_then(|field| field.value.get_uint(0));
    Some((jpeg.to_vec(), orientation))
}

fn read_container_exif(bytes: &[u8]) -> Option<Exif> {
    ExifReader::new()
        .read_from_container(&mut Cursor::new(bytes))
        .ok()
}

/// CR3 keeps the primary TIFF IFD in `CMT1` and exposure EXIF in `CMT2`,
/// both inside `moov`.
fn find_cr3_exif(bytes: &[u8]) -> Option<Exif> {
    find_cr3_tiff_ifd(bytes, b"CMT1")
}

fn find_cr3_metadata(bytes: &[u8]) -> Option<PhotoMetadata> {
    find_cr3_tiff_ifd(bytes, b"CMT2").and_then(|exif| extract_photo_metadata(&exif))
}

fn find_cr3_tiff_ifd(bytes: &[u8], wanted_tag: &[u8; 4]) -> Option<Exif> {
    let moov = find_cr3_atom(bytes, b"moov", None)?;
    moov.windows(4)
        .enumerate()
        .filter(|(_, candidate)| *candidate == wanted_tag)
        .find_map(|(tag_offset, _)| {
            let size_offset = tag_offset.checked_sub(4)?;
            let size_bytes: [u8; 4] = moov
                .get(size_offset..size_offset.checked_add(4)?)?
                .try_into()
                .ok()?;
            let atom_size = u32::from_be_bytes(size_bytes) as usize;
            if !(8..=1_048_576).contains(&atom_size) {
                return None;
            }
            let tiff_start = tag_offset.checked_add(4)?;
            let atom_end = size_offset.checked_add(atom_size)?;
            let tiff = moov.get(tiff_start..atom_end)?;
            if !tiff.starts_with(b"II*\0") && !tiff.starts_with(b"MM\0*") {
                return None;
            }
            ExifReader::new().read_raw(tiff.to_vec()).ok()
        })
}

fn is_cr3_path(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("cr3"))
}

/// CR3 stores its small display JPEG in a Canon UUID atom (`PRVW`), not in the
/// TIFF `JPEGInterchangeFormat` fields read by the generic EXIF path above.
fn find_cr3_preview_jpeg(bytes: &[u8]) -> Option<&[u8]> {
    let payload = find_cr3_atom(bytes, b"uuid", Some(&CR3_PREVIEW_UUID))?;
    if payload.get(0x1c..0x20)? != b"PRVW" {
        return None;
    }

    let length_bytes: [u8; 4] = payload.get(0x2c..0x30)?.try_into().ok()?;
    let jpeg_length = u32::from_be_bytes(length_bytes) as usize;
    let jpeg_end = 0x30usize.checked_add(jpeg_length)?;
    let jpeg = payload.get(0x30..jpeg_end)?;
    jpeg.starts_with(&[0xff, 0xd8, 0xff]).then_some(jpeg)
}

/// Returns the payload of a top-level CR3/ISO-BMFF atom, optionally matching
/// the 16-byte identifier that follows a `uuid` atom header.
fn find_cr3_atom<'a>(
    bytes: &'a [u8],
    wanted_type: &[u8; 4],
    wanted_uuid: Option<&[u8; 16]>,
) -> Option<&'a [u8]> {
    let mut offset = 0usize;
    while let Some(header) = bytes.get(offset..offset.checked_add(8)?) {
        let size32 = u32::from_be_bytes(header[..4].try_into().ok()?);
        let atom_type = &header[4..8];
        let (atom_size, header_size) = match size32 {
            0 => (bytes.len().checked_sub(offset)?, 8usize),
            1 => {
                let extended = bytes.get(offset.checked_add(8)?..offset.checked_add(16)?)?;
                (
                    usize::try_from(u64::from_be_bytes(extended.try_into().ok()?)).ok()?,
                    16usize,
                )
            }
            size => (size as usize, 8usize),
        };
        let end = offset.checked_add(atom_size)?;
        if atom_size < header_size || end > bytes.len() {
            return None;
        }

        let content_start = offset.checked_add(header_size)?;
        let content = bytes.get(content_start..end)?;
        let uuid_matches = match wanted_uuid {
            Some(uuid) if atom_type == b"uuid" => content.starts_with(uuid),
            Some(_) => false,
            None => true,
        };
        if atom_type == wanted_type && uuid_matches {
            return Some(content);
        }
        if atom_size == 0 {
            return None;
        }
        offset = end;
    }
    None
}

fn find_embedded_jpeg<'a>(exif: &'a Exif, ifd: In) -> Option<&'a [u8]> {
    let offset = exif
        .get_field(Tag::JPEGInterchangeFormat, ifd)?
        .value
        .get_uint(0)? as usize;
    let length = exif
        .get_field(Tag::JPEGInterchangeFormatLength, ifd)?
        .value
        .get_uint(0)? as usize;
    exif.buf().get(offset..offset.checked_add(length)?)
}

fn extract_photo_metadata(exif: &Exif) -> Option<PhotoMetadata> {
    let iso = exif
        .get_field(Tag::ISOSpeed, In::PRIMARY)
        .or_else(|| exif.get_field(Tag::PhotographicSensitivity, In::PRIMARY))
        // CR3's CMT2 stores ExifIFD tags directly in the TIFF root IFD.
        .or_else(|| exif.get_field(Tag(Context::Tiff, Tag::ISOSpeed.number()), In::PRIMARY))
        .or_else(|| {
            exif.get_field(
                Tag(Context::Tiff, Tag::PhotographicSensitivity.number()),
                In::PRIMARY,
            )
        })
        .and_then(|field| field.value.get_uint(0))
        .unwrap_or(0) as f32;
    let aperture = rational_value(exif, Tag::FNumber).unwrap_or(0.0);
    let shutter = rational_value(exif, Tag::ExposureTime).unwrap_or(0.0);
    (iso > 0.0 || aperture > 0.0 || shutter > 0.0).then_some(PhotoMetadata {
        iso,
        aperture,
        shutter,
    })
}

fn rational_value(exif: &Exif, tag: Tag) -> Option<f32> {
    let field = exif
        .get_field(tag, In::PRIMARY)
        .or_else(|| exif.get_field(Tag(Context::Tiff, tag.number()), In::PRIMARY))?;
    let Value::Rational(values) = &field.value else {
        return None;
    };
    let value = values.first()?;
    (value.denom != 0).then_some(value.num as f32 / value.denom as f32)
}

fn apply_orientation(image: DynamicImage, orientation: u32) -> DynamicImage {
    match orientation {
        2 => image.fliph(),
        3 => image.rotate180(),
        4 => image.flipv(),
        5 => image.rotate90().fliph(),
        6 => image.rotate90(),
        7 => image.rotate270().fliph(),
        8 => image.rotate270(),
        _ => image,
    }
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let temp_path = path.with_extension(format!("tmp-{}", NEXT_ID.fetch_add(1, Ordering::Relaxed)));
    fs::write(&temp_path, bytes).map_err(|error| error.to_string())?;
    match fs::rename(&temp_path, path) {
        Ok(()) => Ok(()),
        Err(_error) if path.is_file() => {
            let _ = fs::remove_file(temp_path);
            Ok(())
        }
        Err(error) => {
            let _ = fs::remove_file(temp_path);
            Err(error.to_string())
        }
    }
}
