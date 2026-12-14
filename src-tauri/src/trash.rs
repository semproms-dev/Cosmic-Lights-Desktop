use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

static NEXT_ENTRY_ID: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize, Serialize)]
struct TrashEntryManifest {
    version: u8,
    id: String,
    original_path: String,
    original_name: String,
    deleted_at_unix_ms: u128,
    has_sidecar: bool,
    rating: Option<u8>,
    #[serde(default)]
    tags: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntrySummary {
    id: String,
    original_path: String,
    original_name: String,
    deleted_at_unix_ms: u128,
    rating: Option<u8>,
    tags: Vec<String>,
    stored_path: String,
}

impl TrashEntrySummary {
    fn new(entry: TrashEntryManifest, entry_dir: &Path) -> Self {
        Self {
            stored_path: entry_dir
                .join(&entry.original_name)
                .to_string_lossy()
                .into_owned(),
            id: entry.id,
            original_path: entry.original_path,
            original_name: entry.original_name,
            deleted_at_unix_ms: entry.deleted_at_unix_ms,
            rating: entry.rating,
            tags: entry.tags,
        }
    }
}

fn entries_directory(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map(|path| path.join("trash").join("entries"))
        .map_err(|error| format!("Could not find the app data folder: {error}"))
}

fn entry_directory_from(entries_dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.bytes().all(|byte| byte.is_ascii_digit() || byte == b'-') {
        return Err("Invalid trash entry identifier".to_string());
    }
    Ok(entries_dir.join(id))
}

fn entry_directory(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    entry_directory_from(&entries_directory(app)?, id)
}

fn read_manifest(path: &Path, expected_id: Option<&str>) -> Result<TrashEntryManifest, String> {
    let raw = fs::read(path.join("entry.json"))
        .map_err(|error| format!("Could not read the trash entry: {error}"))?;
    let manifest: TrashEntryManifest = serde_json::from_slice(&raw)
        .map_err(|error| format!("The trash entry is invalid: {error}"))?;
    if manifest.version != 1 || expected_id.is_some_and(|id| id != manifest.id) {
        return Err("The trash entry has an unsupported format".to_string());
    }
    Ok(manifest)
}

fn copy_and_sync(source: &Path, destination: &Path) -> Result<(), String> {
    let copied = fs::copy(source, destination)
        .map_err(|error| format!("Could not copy {} to trash: {error}", source.display()))?;
    let expected = fs::metadata(source)
        .map_err(|error| format!("Could not inspect {}: {error}", source.display()))?
        .len();
    if copied != expected {
        return Err(format!(
            "Incomplete copy while moving {} to trash",
            source.display()
        ));
    }
    File::open(destination)
        .and_then(|file| file.sync_all())
        .map_err(|error| format!("Could not flush {} to disk: {error}", destination.display()))
}

fn remove_entry_directory(path: &Path) {
    let _ = fs::remove_dir_all(path);
}

#[tauri::command]
pub fn move_photo_to_trash(
    app: AppHandle,
    photo_path: String,
    folder_path: String,
    rating: Option<u8>,
    tags: Vec<String>,
) -> Result<(), String> {
    if rating.is_some_and(|value| !(1..=5).contains(&value)) {
        return Err("Photo rating must be between 1 and 5".to_string());
    }

    // We should check that the item we send to the trash is not empty or lower than 256B on disk
    if tags
        .iter()
        .any(|tag| tag.trim().is_empty() || tag.len() > 256)
    {
        return Err("Photo tags must be non-empty and at most 256 bytes".to_string());
    }

    let canonical_folder = PathBuf::from(&folder_path)
        .canonicalize()
        .map_err(|error| format!("Could not open the photo folder: {error}"))?;
    let canonical_photo = PathBuf::from(&photo_path)
        .canonicalize()
        .map_err(|error| format!("Could not find the photo: {error}"))?;

    if canonical_photo.parent() != Some(canonical_folder.as_path()) {
        return Err("The photo is not directly inside the open folder".to_string());
    }
    if !app.fs_scope().is_allowed(&canonical_photo) {
        return Err("The photo is outside the granted filesystem scope".to_string());
    }
    if !fs::metadata(&canonical_photo)
        .map_err(|error| format!("Could not inspect the photo: {error}"))?
        .is_file()
    {
        return Err("The selected path is not a file".to_string());
    }

    let original_name = canonical_photo
        .file_name()
        .ok_or_else(|| "The photo has no file name".to_string())?
        .to_string_lossy()
        .into_owned();
    let source_sidecar = PathBuf::from(format!("{}.cosmiclights", canonical_photo.display()));
    let has_sidecar = source_sidecar.is_file();
    if has_sidecar && !app.fs_scope().is_allowed(&source_sidecar) {
        return Err("The photo settings file is outside the granted filesystem scope".to_string());
    }

    let app_data = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Could not find the app data folder: {error}"))?;
    let entries_dir = app_data.join("trash").join("entries");
    fs::create_dir_all(&entries_dir)
        .map_err(|error| format!("Could not create the CosmicLights trash: {error}"))?;

    let deleted_at_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|error| format!("System clock is before the Unix epoch: {error}"))?
        .as_millis();
    let (entry_id, entry_dir) = loop {
        let sequence = NEXT_ENTRY_ID.fetch_add(1, Ordering::Relaxed);
        let id = format!("{deleted_at_unix_ms}-{sequence}");
        let path = entries_dir.join(&id);
        match fs::create_dir(&path) {
            Ok(()) => break (id, path),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("Could not prepare a trash entry: {error}")),
        }
    };

    let destination_photo = entry_dir.join(&original_name);
    if let Err(error) = copy_and_sync(&canonical_photo, &destination_photo) {
        remove_entry_directory(&entry_dir);
        return Err(error);
    }

    let destination_sidecar = entry_dir.join(format!("{original_name}.cosmiclights"));
    if has_sidecar {
        if let Err(error) = copy_and_sync(&source_sidecar, &destination_sidecar) {
            remove_entry_directory(&entry_dir);
            return Err(error);
        }
    }

    let manifest = TrashEntryManifest {
        version: 1,
        id: entry_id,
        original_path: canonical_photo.to_string_lossy().into_owned(),
        original_name,
        deleted_at_unix_ms,
        has_sidecar,
        rating,
        tags,
    };
    let manifest_path = entry_dir.join("entry.json");
    let manifest_bytes = match serde_json::to_vec_pretty(&manifest) {
        Ok(bytes) => bytes,
        Err(error) => {
            remove_entry_directory(&entry_dir);
            return Err(format!("Could not prepare the trash entry: {error}"));
        }
    };
    if let Err(error) = fs::write(&manifest_path, manifest_bytes) {
        remove_entry_directory(&entry_dir);
        return Err(format!("Could not save the trash entry: {error}"));
    }
    if let Ok(file) = File::open(&manifest_path) {
        let _ = file.sync_all();
    }

    if has_sidecar {
        if let Err(error) = fs::remove_file(&source_sidecar) {
            remove_entry_directory(&entry_dir);
            return Err(format!(
                "Could not move the photo settings to trash: {error}"
            ));
        }
    }

    if let Err(error) = fs::remove_file(&canonical_photo) {
        if has_sidecar {
            if let Err(restore_error) = fs::copy(&destination_sidecar, &source_sidecar) {
                return Err(format!(
                    "Could not move the photo to trash ({error}) or restore its settings ({restore_error}); the copied files were kept at {}",
                    entry_dir.display()
                ));
            }
        }
        remove_entry_directory(&entry_dir);
        return Err(format!("Could not move the photo to trash: {error}"));
    }

    Ok(())
}

#[tauri::command]
pub fn list_trash_entries(app: AppHandle) -> Result<Vec<TrashEntrySummary>, String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    let mut summaries: Vec<TrashEntrySummary> = Vec::new();
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        if let Ok(manifest) = read_manifest(&item.path(), item.file_name().to_str()) {
            let entry_dir = item.path();
            if app.fs_scope().allow_directory(&entry_dir, false).is_ok() {
                summaries.push(TrashEntrySummary::new(manifest, &entry_dir));
            }
        }
    }
    summaries.sort_by(|a, b| b.deleted_at_unix_ms.cmp(&a.deleted_at_unix_ms));
    Ok(summaries)
}

#[tauri::command]
pub fn count_trash_entries(app: AppHandle) -> Result<usize, String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(0);
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    let mut count = 0;
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        if read_manifest(&item.path(), item.file_name().to_str()).is_ok() {
            count += 1;
        }
    }
    Ok(count)
}

#[tauri::command]
pub fn restore_photo_from_trash(app: AppHandle, id: String) -> Result<TrashEntrySummary, String> {
    let entry_dir = entry_directory(&app, &id)?;
    let manifest = read_manifest(&entry_dir, Some(&id))?;
    let stored_photo = entry_dir.join(&manifest.original_name);
    let original_path = PathBuf::from(&manifest.original_path);
    let original_parent = original_path
        .parent()
        .ok_or_else(|| "The original photo folder is invalid".to_string())?
        .canonicalize()
        .map_err(|error| format!("The original photo folder is unavailable: {error}"))?;
    let destination_photo = original_parent.join(&manifest.original_name);
    if destination_photo.exists() {
        return Err("A file with the original name already exists in that folder".to_string());
    }
    let destination_sidecar =
        PathBuf::from(format!("{}.cosmiclights", destination_photo.display()));
    if manifest.has_sidecar && destination_sidecar.exists() {
        return Err("The original edit settings file already exists in that folder".to_string());
    }

    app.fs_scope()
        .allow_directory(&original_parent, false)
        .map_err(|error| format!("Could not grant access to the original folder: {error}"))?;
    app.asset_protocol_scope()
        .allow_directory(&original_parent, false)
        .map_err(|error| format!("Could not restore access to the original folder: {error}"))?;

    copy_and_sync(&stored_photo, &destination_photo)?;
    if manifest.has_sidecar {
        let stored_sidecar = entry_dir.join(format!("{}.cosmiclights", manifest.original_name));
        if let Err(error) = copy_and_sync(&stored_sidecar, &destination_sidecar) {
            let _ = fs::remove_file(&destination_photo);
            return Err(error);
        }
    }

    fs::remove_dir_all(&entry_dir).map_err(|error| {
        format!("The photo was restored, but its trash copy could not be cleared: {error}")
    })?;
    Ok(TrashEntrySummary::new(manifest, &entry_dir))
}

#[tauri::command]
pub fn delete_trash_entry(app: AppHandle, id: String) -> Result<(), String> {
    let entry_dir = entry_directory(&app, &id)?;
    read_manifest(&entry_dir, Some(&id))?;
    fs::remove_dir_all(&entry_dir)
        .map_err(|error| format!("Could not permanently delete this trash entry: {error}"))
}

#[tauri::command]
pub fn empty_trash(app: AppHandle) -> Result<(), String> {
    let entries_dir = entries_directory(&app)?;
    if !entries_dir.exists() {
        return Ok(());
    }
    let entries = fs::read_dir(&entries_dir)
        .map_err(|error| format!("Could not list the CosmicLights trash: {error}"))?;
    for item in entries {
        let item =
            item.map_err(|error| format!("Could not read the CosmicLights trash: {error}"))?;
        if !item
            .file_type()
            .map_err(|error| format!("Could not inspect a trash entry: {error}"))?
            .is_dir()
        {
            continue;
        }
        let item_path = item.path();
        if read_manifest(&item_path, item.file_name().to_str()).is_ok() {
            fs::remove_dir_all(&item_path).map_err(|error| {
                format!("Could not permanently delete the trash contents: {error}")
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let path = std::env::temp_dir().join(format!(
            "cosmiclights-test-{}-{}",
            std::process::id(),
            NEXT_ENTRY_ID.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&path).unwrap();
        path
    }

    #[test]
    fn entry_ids_reject_path_traversal_and_accept_generated_ids() {
        assert!(entry_directory_from(Path::new("/tmp"), "123-4").is_ok());
        for id in ["", "../secret", "1/2", "abc", "1\\2"] {
            assert!(
                entry_directory_from(Path::new("/tmp"), id).is_err(),
                "accepted {id:?}"
            );
        }
    }

    #[test]
    fn copies_and_syncs_file_contents() {
        let dir = temp_dir();
        let source = dir.join("source.raw");
        let destination = dir.join("copy.raw");
        fs::write(&source, b"sample photo data").unwrap();
        copy_and_sync(&source, &destination).unwrap();
        assert_eq!(fs::read(destination).unwrap(), b"sample photo data");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn copy_failure_does_not_create_destination() {
        let dir = temp_dir();
        let result = copy_and_sync(&dir.join("missing"), &dir.join("copy"));
        assert!(result.is_err());
        assert!(!dir.join("copy").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
