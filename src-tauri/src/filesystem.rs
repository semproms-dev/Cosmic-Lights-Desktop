use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

fn is_unsafe_unix_dir(path: &Path) -> bool {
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

fn validate_dir_name(name: &str) -> Result<&str, String> {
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
pub fn create_directory(app: AppHandle, parent_path: String, name: String) -> Result<String, String> {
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

    let mut entries = fs::read_dir(&target)
        .map_err(|error| format!("Could not inspect the folder: {error}"))?;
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
