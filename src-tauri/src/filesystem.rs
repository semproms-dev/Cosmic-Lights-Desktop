use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

pub(crate) fn is_unsafe_unix_dir(path: &Path) -> bool {
    let raw = path.to_string_lossy();
    let clean = raw.trim_end_matches('/');
    clean.is_empty()
        || clean == "/"
        || ["/proc", "/sys", "/dev", "/run"]
            .iter()
            .any(|dir| clean == *dir || clean.starts_with(&format!("{dir}/")))
}

fn canonical_existing_dir(path: &str) -> Result<PathBuf, String> {
    let canonical = PathBuf::from(path)
        .canonicalize()
        .map_err(|error| format!("Could not open the folder: {error}"))?;
    if !canonical.is_dir() {
        return Err("The selected path is not a directory".to_string());
    }
    if is_unsafe_unix_dir(&canonical) {
        return Err("This location cannot be browsed".to_string());
    }
    Ok(canonical)
}

pub(crate) fn validate_dir_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Folder name cannot be empty".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Invalid folder name".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Folder name cannot contain path separators".to_string());
    }
    // Reject control chars and null bytes.
    if trimmed.chars().any(|c| c.is_control() || c == '\0') {
        return Err("Invalid folder name".to_string());
    }
    Ok(trimmed)
}

#[tauri::command]
pub fn create_directory(
    app: AppHandle,
    parent_path: String,
    name: String,
) -> Result<String, String> {
    let name = validate_dir_name(&name)?;
    let parent = canonical_existing_dir(&parent_path)?;
    if !app.fs_scope().is_allowed(&parent) {
        return Err("The folder is outside the granted filesystem scope".to_string());
    }

    let target = parent.join(name);
    // Ensure the resolved target stays directly under the canonical parent.
    if target.parent() != Some(parent.as_path()) {
        return Err("Invalid folder name".to_string());
    }
    if target.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }

    fs::create_dir(&target).map_err(|error| format!("Could not create the folder: {error}"))?;

    app.fs_scope()
        .allow_directory(&target, false)
        .map_err(|error| error.to_string())?;
    app.asset_protocol_scope()
        .allow_directory(&target, false)
        .map_err(|error| error.to_string())?;

    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn delete_directory(app: AppHandle, path: String) -> Result<(), String> {
    let target = canonical_existing_dir(&path)?;
    if !app.fs_scope().is_allowed(&target) {
        return Err("The folder is outside the granted filesystem scope".to_string());
    }

    let mut entries =
        fs::read_dir(&target).map_err(|error| format!("Could not inspect the folder: {error}"))?;
    if entries
        .next()
        .transpose()
        .map_err(|error| format!("Could not inspect the folder: {error}"))?
        .is_some()
    {
        return Err("The folder is not empty".to_string());
    }

    fs::remove_dir(&target).map_err(|error| format!("Could not delete the folder: {error}"))?;
    Ok(())
}

/// Renames one directory without moving it to another parent.
///
/// The destination is always a sibling of the canonical source, so a rename can
/// never be used to move a folder outside the location the user is browsing.
#[tauri::command]
pub fn rename_directory(app: AppHandle, path: String, name: String) -> Result<String, String> {
    let name = validate_dir_name(&name)?;
    let source = canonical_existing_dir(&path)?;
    if !app.fs_scope().is_allowed(&source) {
        return Err("The folder is outside the granted filesystem scope".to_string());
    }

    let parent = source
        .parent()
        .ok_or_else(|| "The folder has no parent".to_string())?;
    let old_name = source
        .file_name()
        .ok_or_else(|| "The folder has no file name".to_string())?;
    if old_name == std::ffi::OsStr::new(name) {
        return Ok(source.to_string_lossy().into_owned());
    }

    let destination = parent.join(name);
    if destination.parent() != Some(parent) {
        return Err("Invalid folder name".to_string());
    }
    if destination.exists() {
        // A case-only rename resolves to the same directory on case-insensitive
        // filesystems, so it must not count as a collision.
        let same_directory = destination
            .canonicalize()
            .map(|resolved| resolved == source)
            .unwrap_or(false);
        if !same_directory {
            return Err("A file or folder with that name already exists".to_string());
        }
    }

    fs::rename(&source, &destination)
        .map_err(|error| format!("Could not rename the folder: {error}"))?;

    // Keep browsing the renamed folder possible without requiring a fresh grant.
    let _ = app.fs_scope().allow_directory(&destination, false);
    let _ = app
        .asset_protocol_scope()
        .allow_directory(&destination, false);

    Ok(destination.to_string_lossy().into_owned())
}

pub(crate) fn validate_file_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("File name cannot be empty".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Invalid file name".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("File name cannot contain path separators".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c == '\0') {
        return Err("Invalid file name".to_string());
    }
    Ok(trimmed)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenamedPhoto {
    path: String,
    name: String,
}

/// Renames a photo inside the open directory, keeping its extension and moving
/// its `.cosmiclights` sidecar along with it.
///
/// The frontend sends the complete new file name (base + original extension);
/// the extension is validated so a rename can never turn a RAW into a file the
/// decoder cannot open.
#[tauri::command]
pub fn rename_photo(
    app: AppHandle,
    photo_path: String,
    folder_path: String,
    new_name: String,
) -> Result<RenamedPhoto, String> {
    let new_name = validate_file_name(&new_name)?;
    let folder = canonical_existing_dir(&folder_path)?;
    let photo = PathBuf::from(&photo_path)
        .canonicalize()
        .map_err(|error| format!("Could not find the photo: {error}"))?;

    if photo.parent() != Some(folder.as_path()) {
        return Err("The photo is not directly inside the open folder".to_string());
    }
    if !photo.is_file() {
        return Err("The selected path is not a file".to_string());
    }
    if !app.fs_scope().is_allowed(&photo) {
        return Err("The photo is outside the granted filesystem scope".to_string());
    }

    let old_name = photo
        .file_name()
        .ok_or_else(|| "The photo has no file name".to_string())?
        .to_string_lossy()
        .into_owned();
    if new_name == old_name {
        return Ok(RenamedPhoto {
            path: photo.to_string_lossy().into_owned(),
            name: old_name,
        });
    }

    let destination = folder.join(new_name);
    if destination.parent() != Some(folder.as_path()) {
        return Err("Invalid file name".to_string());
    }
    if photo.extension() != destination.extension() {
        return Err("The file extension cannot be changed".to_string());
    }
    if destination.exists() {
        return Err("A file or folder with that name already exists".to_string());
    }

    let source_sidecar = PathBuf::from(format!("{}.cosmiclights", photo.display()));
    let destination_sidecar = PathBuf::from(format!("{}.cosmiclights", destination.display()));
    let has_sidecar = source_sidecar.is_file();
    if has_sidecar && destination_sidecar.exists() {
        return Err("A file with that name already exists".to_string());
    }
    if has_sidecar && !app.fs_scope().is_allowed(&source_sidecar) {
        return Err("The photo settings file is outside the granted filesystem scope".to_string());
    }

    if has_sidecar {
        fs::rename(&source_sidecar, &destination_sidecar)
            .map_err(|error| format!("Could not rename the photo settings file: {error}"))?;
    }
    if let Err(error) = fs::rename(&photo, &destination) {
        if has_sidecar {
            let _ = fs::rename(&destination_sidecar, &source_sidecar);
        }
        return Err(format!("Could not rename the photo: {error}"));
    }

    Ok(RenamedPhoto {
        path: destination.to_string_lossy().into_owned(),
        name: new_name.to_string(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_directory_names_and_trims_outer_spaces() {
        assert_eq!(validate_dir_name("  Summer trip  "), Ok("Summer trip"));
        for name in ["", "   "] {
            assert!(validate_dir_name(name).is_err());
        }
        for name in [".", "..", "../escape", "a/b", "a\\b", "bad\nname"] {
            assert!(validate_dir_name(name).is_err(), "accepted {name:?}");
        }
    }

    #[test]
    fn validates_photo_names_and_keeps_filename_extension_available() {
        assert_eq!(validate_file_name("  edited.RAW  "), Ok("edited.RAW"));
        for name in [
            "",
            " ",
            ".",
            "..",
            "../photo.raw",
            "x/y.raw",
            "x\\y.raw",
            "bad\tname.raw",
        ] {
            assert!(validate_file_name(name).is_err(), "accepted {name:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn blocks_system_roots_and_children_but_allows_normal_locations() {
        for path in ["/", "/proc", "/proc/1", "/sys", "/dev", "/run/user"] {
            assert!(is_unsafe_unix_dir(Path::new(path)), "allowed {path}");
        }
        for path in ["/home/user", "/private/proc", "/var/run-data"] {
            assert!(!is_unsafe_unix_dir(Path::new(path)), "blocked {path}");
        }
    }
}
