//! Import, inspect, and explicitly delete photos from one selected camera.
mod detail;
#[cfg(unix)]
mod gphoto;
mod thumbnails;

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, ipc::Channel};
use tauri_plugin_fs::FsExt;

const MAX_FOLDERS: usize = 16_384;
const MAX_IMAGES: usize = 1_000_000;
const MAX_DEPTH: usize = 64;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraSelection {
    pub bus: u8,
    pub address: u8,
    pub vendor_id: u16,
    pub product_id: u16,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportProgress {
    pub total: Option<usize>,
    pub processed: usize,
    pub imported: usize,
    pub failed: usize,
    pub current_file: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFailure {
    pub folder: String,
    pub name: String,
    pub error: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraImportResult {
    pub folder_path: String,
    pub total: usize,
    pub imported: usize,
    pub failed: usize,
    pub failures: Vec<ImportFailure>,
}

/// Supported image found on a camera, without downloading it.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraFileInfo {
    pub folder: String,
    pub name: String,
}

#[derive(Clone, Debug)]
struct CameraImage {
    folder: String,
    name: String,
}

// Testable transfer boundary; the adapter owns and closes the native session.
trait CameraSource {
    fn files(&self, folder: &str) -> Result<Vec<String>, String>;
    fn folders(&self, folder: &str) -> Result<Vec<String>, String>;
    fn download(&self, image: &CameraImage, output: &File) -> Result<(), String>;
}

#[tauri::command]
pub async fn import_camera_images(
    app: AppHandle,
    device: CameraSelection,
    destination: String,
    on_progress: Channel<ImportProgress>,
) -> Result<CameraImportResult, String> {
    run_camera_import(app, device, destination, on_progress, None).await
}

/// Download only explicitly selected photos, revalidated against the camera.
#[tauri::command]
pub async fn import_selected_camera_images(
    app: AppHandle,
    device: CameraSelection,
    destination: String,
    images: Vec<CameraFileInfo>,
    on_progress: Channel<ImportProgress>,
) -> Result<CameraImportResult, String> {
    if images.is_empty() || images.len() > MAX_IMAGES {
        return Err("Select at least one image and no more than the supported image limit".into());
    }
    run_camera_import(app, device, destination, on_progress, Some(images)).await
}

async fn run_camera_import(
    app: AppHandle,
    device: CameraSelection,
    destination: String,
    on_progress: Channel<ImportProgress>,
    images: Option<Vec<CameraFileInfo>>,
) -> Result<CameraImportResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // Progress messages are advisory. A disconnected UI must not discard
        // completed transfers or turn an already saved file into a failure.
        let notify = |progress: ImportProgress| {
            let _ = on_progress.send(progress);
        };
        notify(scanning_progress());
        let destination = validate_destination(&app, &destination)?;
        let _access = crate::devices::USB_ACCESS.try_lock().map_err(|_| {
            "USB camera access is busy; try again after the current operation finishes".to_string()
        })?;
        validate_camera(&device)?;
        import_selected(&app, &device, &destination, images.as_deref(), notify)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Count supported photos on a selected camera without downloading them.
#[tauri::command]
pub async fn analyze_camera_images(device: CameraSelection) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _access = crate::devices::USB_ACCESS.try_lock().map_err(|_| {
            "USB camera access is busy; try again after the current operation finishes".to_string()
        })?;
        validate_camera(&device)?;
        analyze_selected(&device).map(|files| files.len())
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Return the supported photo inventory on a selected camera without
/// downloading files or creating local folders.
#[tauri::command]
pub async fn list_camera_images(device: CameraSelection) -> Result<Vec<CameraFileInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _access = crate::devices::USB_ACCESS.try_lock().map_err(|_| {
            "USB camera access is busy; try again after the current operation finishes".to_string()
        })?;
        validate_camera(&device)?;
        analyze_selected(&device)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Read only camera-provided previews, in small batches sharing one USB session.
#[tauri::command]
pub async fn get_camera_thumbnails(
    device: CameraSelection,
    images: Vec<CameraFileInfo>,
    max_dimension: Option<u32>,
) -> Result<Vec<thumbnails::CameraThumbnail>, String> {
    thumbnails::validate_requests(&images)?;
    let max_dimension = thumbnails::validate_dimension(max_dimension)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _access = crate::devices::USB_ACCESS
            .try_lock()
            .map_err(|_| "USB camera access is busy".to_string())?;
        validate_camera(&device)?;
        thumbnails::load(&device, &images, max_dimension)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Explicit detail inspection of one original; temporary data is not imported.
#[tauri::command]
pub async fn get_camera_image_detail(
    device: CameraSelection,
    image: CameraFileInfo,
) -> Result<detail::CameraDetail, String> {
    thumbnails::validate_requests(std::slice::from_ref(&image))?;
    tauri::async_runtime::spawn_blocking(move || {
        let _access = crate::devices::USB_ACCESS
            .try_lock()
            .map_err(|_| "USB camera access is busy".to_string())?;
        validate_camera(&device)?;
        detail::load(&device, &image)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Permanently delete one explicitly selected original from the camera.
#[tauri::command]
pub async fn delete_camera_image(
    device: CameraSelection,
    folder: String,
    name: String,
) -> Result<(), String> {
    let image = CameraFileInfo { folder, name };
    validate_delete_request(&image)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _access = crate::devices::USB_ACCESS.try_lock().map_err(|_| {
            "USB camera access is busy; try again after the current operation finishes".to_string()
        })?;
        validate_camera(&device)?;
        delete_selected(&device, &image)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn validate_delete_request(image: &CameraFileInfo) -> Result<(), String> {
    validate_component(&image.name)?;
    if !supported_photo(&image.name) || !image.folder.starts_with('/') {
        return Err("Unsupported camera image deletion request".into());
    }
    if image.folder != "/" {
        for component in image.folder[1..].split('/') {
            validate_component(component)?;
        }
    }
    Ok(())
}

#[cfg(unix)]
fn delete_selected(device: &CameraSelection, image: &CameraFileInfo) -> Result<(), String> {
    let camera = gphoto::Camera::open(device)?;
    validate_camera(device)?;
    if !camera.files(&image.folder)?.contains(&image.name) {
        return Err(
            "The selected image is no longer available on this camera; reload the image list"
                .into(),
        );
    }
    camera.delete(image)
}

#[cfg(not(unix))]
fn delete_selected(_: &CameraSelection, _: &CameraFileInfo) -> Result<(), String> {
    Err("Camera image deletion currently requires Linux/macOS with libgphoto2 installed".into())
}

fn scanning_progress() -> ImportProgress {
    ImportProgress {
        total: None,
        processed: 0,
        imported: 0,
        failed: 0,
        current_file: None,
    }
}

fn validate_destination(app: &AppHandle, destination: &str) -> Result<PathBuf, String> {
    let path = Path::new(destination)
        .canonicalize()
        .map_err(|error| format!("Could not open the import destination: {error}"))?;
    if !path.is_dir() || crate::filesystem::is_unsafe_unix_dir(&path) {
        return Err("The import destination is not an allowed directory".into());
    }
    if !app.fs_scope().is_allowed(&path) {
        return Err("Select the import destination using the native folder dialog first".into());
    }
    Ok(path)
}

fn validate_camera(selected: &CameraSelection) -> Result<(), String> {
    let devices = rusb::devices().map_err(|error| error.to_string())?;
    let camera = devices
        .iter()
        .find(|device| device.bus_number() == selected.bus && device.address() == selected.address)
        .ok_or("The selected camera is disconnected; search devices again")?;
    let descriptor = camera
        .device_descriptor()
        .map_err(|error| error.to_string())?;
    if descriptor.vendor_id() != selected.vendor_id
        || descriptor.product_id() != selected.product_id
    {
        return Err(
            "The USB address now belongs to a different device; search devices again".into(),
        );
    }
    let imaging = (0..descriptor.num_configurations()).any(|index| {
        camera.config_descriptor(index).is_ok_and(|config| {
            config.interfaces().any(|interface| {
                interface.descriptors().any(|alt| {
                    (alt.class_code(), alt.sub_class_code(), alt.protocol_code()) == (6, 1, 1)
                })
            })
        })
    });
    if !imaging {
        return Err(
            "The selected device does not expose a supported still-image camera interface".into(),
        );
    }
    Ok(())
}

#[cfg(unix)]
fn import_selected(
    app: &AppHandle,
    selected: &CameraSelection,
    destination: &Path,
    requested: Option<&[CameraFileInfo]>,
    notify: impl FnMut(ImportProgress),
) -> Result<CameraImportResult, String> {
    let camera = gphoto::Camera::open(selected)?;
    // Validate the selection again after opening a session (USB hotplug).
    validate_camera(selected)?;
    let grant = |folder: &Path| {
        app.fs_scope()
            .allow_directory(folder, false)
            .map_err(|error| error.to_string())?;
        app.asset_protocol_scope()
            .allow_directory(folder, false)
            .map_err(|error| error.to_string())
    };
    match requested {
        Some(images) => import_requested(&camera, destination, Some(images), grant, notify),
        None => import_all(&camera, destination, grant, notify),
    }
}

#[cfg(unix)]
fn analyze_selected(selected: &CameraSelection) -> Result<Vec<CameraFileInfo>, String> {
    let camera = gphoto::Camera::open(selected)?;
    // Recheck after opening the native session to catch USB hotplug/address reuse.
    validate_camera(selected)?;
    let images = enumerate(&camera)?;
    Ok(images
        .into_iter()
        .map(|image| CameraFileInfo {
            folder: image.folder,
            name: image.name,
        })
        .collect())
}

#[cfg(not(unix))]
fn analyze_selected(_: &CameraSelection) -> Result<Vec<CameraFileInfo>, String> {
    Err("Camera analysis currently requires Linux/macOS with libgphoto2 and its camera drivers installed".into())
}

#[cfg(not(unix))]
fn import_selected(
    _: &AppHandle,
    _: &CameraSelection,
    _: &Path,
    _: Option<&[CameraFileInfo]>,
    _: impl FnMut(ImportProgress),
) -> Result<CameraImportResult, String> {
    Err("Camera transfer currently requires Linux/macOS with libgphoto2 and its camera drivers installed".into())
}

fn supported_photo(name: &str) -> bool {
    // Keep in sync with src/components/canvas/rawFormats.ts.
    Path::new(name)
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "jpg" | "jpeg" | "arw" | "cr2" | "cr3" | "nef" | "dng" | "raf" | "orf" | "rw2"
            )
        })
}

fn validate_component(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.ends_with(['.', ' '])
        || name
            .chars()
            .any(|c| c.is_control() || "/\\:<>\"|?*".contains(c))
    {
        return Err("The camera returned an invalid file or folder name".into());
    }
    Ok(())
}

fn enumerate(source: &impl CameraSource) -> Result<Vec<CameraImage>, String> {
    let mut pending = vec![("/".to_string(), 0)];
    let mut visited = HashSet::new();
    let mut images = Vec::new();
    while let Some((folder, depth)) = pending.pop() {
        if !visited.insert(folder.clone()) {
            continue;
        }
        if visited.len() > MAX_FOLDERS || depth > MAX_DEPTH {
            return Err("The camera folder tree exceeds the supported discovery limits".into());
        }
        let mut files = source.files(&folder)?;
        files.sort();
        files.dedup();
        for name in files {
            validate_component(&name)?;
            if supported_photo(&name) {
                images.push(CameraImage {
                    folder: folder.clone(),
                    name,
                });
                if images.len() > MAX_IMAGES {
                    return Err("Too many images on the camera".into());
                }
            }
        }
        let mut folders = source.folders(&folder)?;
        folders.sort();
        folders.dedup();
        for name in folders.into_iter().rev() {
            validate_component(&name)?;
            let child = if folder == "/" {
                format!("/{name}")
            } else {
                format!("{folder}/{name}")
            };
            pending.push((child, depth + 1));
            if pending.len() + visited.len() > MAX_FOLDERS {
                return Err("The camera folder tree exceeds the supported discovery limits".into());
            }
        }
    }
    Ok(images)
}

fn new_import_folder(destination: &Path) -> Result<PathBuf, String> {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| error.to_string())?
        .as_millis();
    for suffix in 0..1000 {
        let path = destination.join(format!("CosmicLights-Import-{timestamp}-{suffix}"));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        match builder.create(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Could not create the import folder: {error}")),
        }
    }
    Err("Could not allocate a unique import folder".into())
}

fn select_images(
    inventory: Vec<CameraImage>,
    requested: Option<&[CameraFileInfo]>,
) -> Result<Vec<CameraImage>, String> {
    let Some(requested) = requested else {
        return Ok(inventory);
    };
    if requested.is_empty() || requested.len() > MAX_IMAGES {
        return Err("Select at least one image and no more than the supported image limit".into());
    }
    let mut wanted: HashMap<String, HashSet<String>> = HashMap::new();
    for image in requested {
        validate_component(&image.name)?;
        wanted
            .entry(image.folder.clone())
            .or_default()
            .insert(image.name.clone());
    }
    let selected = inventory
        .into_iter()
        .filter(|image| {
            wanted
                .get_mut(image.folder.as_str())
                .is_some_and(|names| names.remove(image.name.as_str()))
        })
        .collect();
    if wanted.values().any(|names| !names.is_empty()) {
        return Err(
            "Some selected images are no longer available on this camera; reload the image list"
                .into(),
        );
    }
    Ok(selected)
}

fn import_all(
    source: &impl CameraSource,
    destination: &Path,
    grant: impl FnOnce(&Path) -> Result<(), String>,
    notify: impl FnMut(ImportProgress),
) -> Result<CameraImportResult, String> {
    import_requested(source, destination, None, grant, notify)
}

fn import_requested(
    source: &impl CameraSource,
    destination: &Path,
    requested: Option<&[CameraFileInfo]>,
    grant: impl FnOnce(&Path) -> Result<(), String>,
    mut notify: impl FnMut(ImportProgress),
) -> Result<CameraImportResult, String> {
    // Only inventory-owned paths reach the download adapter. Never trust
    // remote folders/filenames supplied by the frontend directly.
    let images = select_images(enumerate(source)?, requested)?;
    let total = images.len();
    let mut progress = ImportProgress {
        total: Some(total),
        ..scanning_progress()
    };
    notify(progress.clone());
    if total == 0 {
        return Ok(CameraImportResult {
            folder_path: destination.to_string_lossy().into(),
            total,
            imported: 0,
            failed: 0,
            failures: Vec::new(),
        });
    }
    let folder = new_import_folder(destination)?;
    if let Err(error) = grant(&folder) {
        let _ = fs::remove_dir(&folder); // Empty folder created by this request only.
        return Err(error);
    }
    let mut failures = Vec::new();
    for (index, image) in images.iter().enumerate() {
        progress.current_file = Some(image.name.clone());
        notify(progress.clone());
        // Flatten all camera folders so usePhotoLibrary.openPath can list the
        // complete import. Prefixes prevent cross-card/name collisions.
        let filename = format!("{:06}_{}", index + 1, image.name);
        let output = folder.join(filename);
        match transfer_one(source, image, &folder, &output, index) {
            Ok(()) => progress.imported += 1,
            Err(error) => {
                progress.failed += 1;
                failures.push(ImportFailure {
                    folder: image.folder.clone(),
                    name: image.name.clone(),
                    error,
                });
            }
        }
        progress.processed += 1;
        progress.current_file = None;
        notify(progress.clone());
    }
    Ok(CameraImportResult {
        folder_path: folder.to_string_lossy().into(),
        total,
        imported: progress.imported,
        failed: progress.failed,
        failures,
    })
}

fn transfer_one(
    source: &impl CameraSource,
    image: &CameraImage,
    folder: &Path,
    destination: &Path,
    index: usize,
) -> Result<(), String> {
    let temporary = folder.join(format!(".cosmic-import-{index}.part"));
    let output = OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .open(&temporary)
        .map_err(|error| format!("Could not create the download file: {error}"))?;
    let result = (|| {
        source.download(image, &output)?;
        output
            .sync_all()
            .map_err(|error| format!("Could not save the image: {error}"))?;
        if output.metadata().map_err(|error| error.to_string())?.len() == 0 {
            return Err("The camera returned an empty image".into());
        }
        // Publish atomically without replacement, including on FAT/exFAT
        // destinations which do not support hard links.
        publish_no_replace(&temporary, destination)
            .map_err(|error| format!("Could not publish the downloaded image: {error}"))?;
        Ok(())
    })();
    drop(output);
    match (result, fs::remove_file(&temporary)) {
        (Ok(()), _) => Ok(()), // Published image is valid even if temp cleanup fails.
        (Err(error), Ok(())) => Err(error),
        (Err(error), Err(cleanup)) => Err(format!(
            "{error}; could not remove {}: {cleanup}",
            temporary.display()
        )),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn publish_no_replace(source: &Path, destination: &Path) -> std::io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let source = CString::new(source.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
    let destination = CString::new(destination.as_os_str().as_bytes())
        .map_err(|_| std::io::Error::from(std::io::ErrorKind::InvalidInput))?;
    // SAFETY: Both NUL-terminated paths live through the call. These flags
    // guarantee exclusion at publication time, unlike a check then rename.
    let result = unsafe {
        #[cfg(target_os = "linux")]
        {
            libc::renameat2(
                libc::AT_FDCWD,
                source.as_ptr(),
                libc::AT_FDCWD,
                destination.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        }
        #[cfg(target_os = "macos")]
        {
            libc::renamex_np(source.as_ptr(), destination.as_ptr(), libc::RENAME_EXCL)
        }
    };
    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn publish_no_replace(source: &Path, destination: &Path) -> std::io::Result<()> {
    fs::hard_link(source, destination)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let path = std::env::temp_dir().join(format!(
                "cosmic-camera-test-{}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[derive(Default)]
    struct MockCamera {
        files: BTreeMap<String, Vec<String>>,
        folders: BTreeMap<String, Vec<String>>,
        failed: HashSet<String>,
    }
    impl MockCamera {
        fn root(names: &[&str]) -> Self {
            Self {
                files: [(
                    "/".into(),
                    names.iter().map(|name| name.to_string()).collect(),
                )]
                .into(),
                ..Self::default()
            }
        }
    }
    impl CameraSource for MockCamera {
        fn files(&self, folder: &str) -> Result<Vec<String>, String> {
            Ok(self.files.get(folder).cloned().unwrap_or_default())
        }
        fn folders(&self, folder: &str) -> Result<Vec<String>, String> {
            Ok(self.folders.get(folder).cloned().unwrap_or_default())
        }
        fn download(&self, image: &CameraImage, mut output: &File) -> Result<(), String> {
            output
                .write_all(format!("{}/{}", image.folder, image.name).as_bytes())
                .map_err(|error| error.to_string())?;
            if self.failed.contains(&image.name) {
                Err("Camera disconnected during transfer".into())
            } else {
                Ok(())
            }
        }
    }

    #[test]
    fn downloads_nested_cards_and_preserves_duplicate_names_without_videos() {
        let destination = Temp::new();
        let source = MockCamera {
            files: [
                ("/".into(), vec!["cover.JPG".into(), "clip.MP4".into()]),
                ("/card1/DCIM".into(), vec!["IMG_0001.CR3".into()]),
                ("/card2/DCIM".into(), vec!["IMG_0001.CR3".into()]),
            ]
            .into(),
            folders: [
                ("/".into(), vec!["card1".into(), "card2".into()]),
                ("/card1".into(), vec!["DCIM".into()]),
                ("/card2".into(), vec!["DCIM".into()]),
            ]
            .into(),
            ..MockCamera::default()
        };
        let result = import_all(&source, &destination.0, |_| Ok(()), |_| {}).unwrap();
        assert_eq!((result.total, result.imported, result.failed), (3, 3, 0));
        let imported = Path::new(&result.folder_path);
        assert_eq!(fs::read_dir(imported).unwrap().count(), 3);
        assert_eq!(
            fs::read_to_string(imported.join("000002_IMG_0001.CR3")).unwrap(),
            "/card1/DCIM/IMG_0001.CR3"
        );
        assert_eq!(
            fs::read_to_string(imported.join("000003_IMG_0001.CR3")).unwrap(),
            "/card2/DCIM/IMG_0001.CR3"
        );
    }

    #[test]
    fn partial_failure_keeps_successes_cleans_temporary_and_reports_exact_progress() {
        let destination = Temp::new();
        let mut source = MockCamera::root(&["bad.CR3", "good.JPG"]);
        source.failed.insert("bad.CR3".into());
        let mut messages = Vec::new();
        let result = import_all(&source, &destination.0, |_| Ok(()), |p| messages.push(p)).unwrap();
        assert_eq!((result.total, result.imported, result.failed), (2, 1, 1));
        assert_eq!(result.failures[0].name, "bad.CR3");
        assert_eq!(fs::read_dir(&result.folder_path).unwrap().count(), 1);
        let last = messages.last().unwrap();
        assert_eq!(
            (last.total, last.processed, last.imported, last.failed),
            (Some(2), 2, 1, 1)
        );
        assert!(last.current_file.is_none());
        for p in &messages {
            assert_eq!(p.processed, p.imported + p.failed);
            assert!(p.processed <= p.total.unwrap());
        }
        assert!(
            messages
                .iter()
                .any(|p| p.current_file.as_deref() == Some("bad.CR3"))
        );
    }

    #[test]
    fn atomic_publication_never_replaces_existing_file() {
        let folder = Temp::new();
        let final_path = folder.0.join("existing.JPG");
        fs::write(&final_path, "Keep me").unwrap();
        let image = CameraImage {
            folder: "/".into(),
            name: "new.JPG".into(),
        };
        assert!(transfer_one(&MockCamera::default(), &image, &folder.0, &final_path, 0).is_err());
        assert_eq!(fs::read_to_string(&final_path).unwrap(), "Keep me");
        assert_eq!(fs::read_dir(&folder.0).unwrap().count(), 1);
    }

    #[test]
    fn malformed_names_and_traversal_fail_before_creating_import_folder() {
        let destination = Temp::new();
        for bad in [
            "../escape.JPG",
            "/absolute.CR3",
            "x\\escape.JPG",
            "C:escape.JPG",
        ] {
            assert!(
                import_all(
                    &MockCamera::root(&[bad]),
                    &destination.0,
                    |_| Ok(()),
                    |_| {}
                )
                .is_err()
            );
        }
        let source = MockCamera {
            folders: [("/".into(), vec!["..".into()])].into(),
            ..MockCamera::default()
        };
        assert!(enumerate(&source).is_err());
        assert_eq!(fs::read_dir(&destination.0).unwrap().count(), 0);
    }

    #[test]
    fn empty_camera_creates_no_folder_and_unauthorized_grant_leaves_no_files() {
        let destination = Temp::new();
        let result = import_all(
            &MockCamera::default(),
            &destination.0,
            |_| panic!("No grant needed"),
            |_| {},
        )
        .unwrap();
        assert_eq!(result.imported, 0);
        assert_eq!(fs::read_dir(&destination.0).unwrap().count(), 0);
        assert!(
            import_all(
                &MockCamera::root(&["IMG.JPG"]),
                &destination.0,
                |_| Err("Denied".into()),
                |_| {}
            )
            .is_err()
        );
        assert_eq!(fs::read_dir(&destination.0).unwrap().count(), 0);
    }

    #[test]
    fn progress_contract_is_camel_case_and_scanning_has_unknown_total() {
        let value = serde_json::to_value(scanning_progress()).unwrap();
        assert!(value["total"].is_null());
        assert!(value["currentFile"].is_null());
        assert_eq!(value["processed"], 0);
        assert!(value.get("current_file").is_none());
    }

    #[test]
    fn supported_formats_match_the_editor() {
        let formats = include_str!("../../src/components/canvas/rawFormats.ts");
        let extensions: Vec<_> = formats
            .split('\'')
            .filter_map(|part| part.strip_prefix('.'))
            .filter(|part| part.chars().all(|c| c.is_ascii_alphanumeric()))
            .collect();
        assert!(!extensions.is_empty());
        for extension in extensions {
            assert!(
                supported_photo(&format!("image.{}", extension.to_uppercase())),
                "Missing {extension}"
            );
        }
        assert!(!supported_photo("video.mp4"));
        assert!(!supported_photo("notes.txt"));
    }

    #[test]
    fn manual_import_matches_folder_and_name_deduplicates_and_counts_only_selection() {
        let destination = Temp::new();
        let source = MockCamera {
            files: [
                ("/".into(), vec!["unselected.JPG".into()]),
                ("/card1".into(), vec!["IMG.CR3".into()]),
                ("/card2".into(), vec!["IMG.CR3".into()]),
            ]
            .into(),
            folders: [("/".into(), vec!["card1".into(), "card2".into()])].into(),
            ..MockCamera::default()
        };
        let requested = vec![
            CameraFileInfo {
                folder: "/card2".into(),
                name: "IMG.CR3".into(),
            },
            CameraFileInfo {
                folder: "/card2".into(),
                name: "IMG.CR3".into(),
            },
        ];
        let mut messages = Vec::new();
        let result = import_requested(
            &source,
            &destination.0,
            Some(&requested),
            |_| Ok(()),
            |p| messages.push(p),
        )
        .unwrap();
        assert_eq!((result.total, result.imported, result.failed), (1, 1, 0));
        assert_eq!(fs::read_dir(&result.folder_path).unwrap().count(), 1);
        assert_eq!(
            fs::read_to_string(Path::new(&result.folder_path).join("000001_IMG.CR3")).unwrap(),
            "/card2/IMG.CR3"
        );
        assert!(messages.iter().all(|message| message.total == Some(1)));
        assert_eq!(messages.last().unwrap().processed, 1);
    }

    #[test]
    fn manual_import_rejects_empty_missing_unsupported_and_untrusted_paths_before_writing() {
        let destination = Temp::new();
        let source = MockCamera::root(&["exists.JPG", "clip.MP4"]);
        for requested in [
            vec![],
            vec![CameraFileInfo {
                folder: "/".into(),
                name: "missing.JPG".into(),
            }],
            vec![CameraFileInfo {
                folder: "/".into(),
                name: "clip.MP4".into(),
            }],
            vec![CameraFileInfo {
                folder: "/../../".into(),
                name: "exists.JPG".into(),
            }],
            vec![CameraFileInfo {
                folder: "/".into(),
                name: "../exists.JPG".into(),
            }],
            vec![
                CameraFileInfo {
                    folder: "/".into(),
                    name: "exists.JPG".into(),
                },
                CameraFileInfo {
                    folder: "/".into(),
                    name: "removed.JPG".into(),
                },
            ],
        ] {
            assert!(
                import_requested(
                    &source,
                    &destination.0,
                    Some(&requested),
                    |_| panic!("Invalid selection must not create/grant a folder"),
                    |_| {}
                )
                .is_err()
            );
            assert_eq!(fs::read_dir(&destination.0).unwrap().count(), 0);
        }
    }
}

#[cfg(test)]
mod deletion_tests {
    use super::*;

    #[test]
    fn deletion_accepts_only_absolute_camera_folders_and_supported_filenames() {
        for folder in ["/", "/store/DCIM/100CANON"] {
            assert!(
                validate_delete_request(&CameraFileInfo {
                    folder: folder.into(),
                    name: "IMG.CR3".into()
                })
                .is_ok()
            );
        }
        for (folder, name) in [
            ("relative", "IMG.JPG"),
            ("/../DCIM", "IMG.JPG"),
            ("/DCIM/", "IMG.JPG"),
            ("//DCIM", "IMG.JPG"),
            ("/DCIM", "../IMG.JPG"),
            ("/", "clip.MP4"),
            ("/", "IMG.JPG\0"),
            ("/", ""),
        ] {
            assert!(
                validate_delete_request(&CameraFileInfo {
                    folder: folder.into(),
                    name: name.into()
                })
                .is_err()
            );
        }
    }
}
