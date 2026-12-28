mod camera_importer;
mod device_catalog;
mod devices;
mod filesystem;
mod mcp_bridge;
mod nlm;
mod photo_preview;
mod trash;

use tauri::Manager;
use tauri_plugin_fs::FsExt;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

/// Grants the frontend read access to one directory chosen in the native dialog.
///
/// The filesystem plugin needs the path in its scope for `readDir`/`readFile`,
/// and the asset protocol needs it to serve JPEG thumbnails to `<img>` tags.
/// Both grants are limited to that single directory (no subdirectories), so no
/// broad scope has to be baked into `tauri.conf.json`.
#[tauri::command]
fn grant_photo_directory(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let directory = std::path::Path::new(&path);
    app.asset_protocol_scope()
        .allow_directory(directory, false)
        .map_err(|error| error.to_string())?;
    app.fs_scope()
        .allow_directory(directory, false)
        .map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_hid::init())
        .manage(mcp_bridge::McpBridge::new())
        .setup(|app| {
            // The MCP bridge is optional: if the loopback port cannot be
            // opened, the editor must still start normally.
            if let Err(error) = mcp_bridge::start(app.handle()) {
                eprintln!("could not start the MCP bridge: {error}");
            }
            Ok(())
        })
        .on_window_event(|_window, _event| {
            #[cfg(target_os = "linux")]
            close_without_teardown(_event);
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            grant_photo_directory,
            devices::list_usb_devices,
            camera_importer::import_camera_images,
            camera_importer::import_selected_camera_images,
            camera_importer::analyze_camera_images,
            camera_importer::list_camera_images,
            camera_importer::get_camera_thumbnails,
            camera_importer::get_camera_image_detail,
            camera_importer::delete_camera_image,
            filesystem::create_directory,
            filesystem::delete_directory,
            filesystem::rename_directory,
            filesystem::rename_photo,
            photo_preview::get_raw_photo_preview,
            photo_preview::get_raw_photo_metadata,
            photo_preview::prioritize_raw_photo_preview,
            photo_preview::prioritize_raw_photo_previews,
            nlm::nlm_denoise_native,
            nlm::nlm_cancel_native,
            trash::move_photo_to_trash,
            trash::move_photos_to_trash,
            trash::list_trash_entries,
            trash::count_trash_entries,
            trash::restore_photo_from_trash,
            trash::restore_photos_from_trash,
            trash::delete_trash_entry,
            trash::empty_trash,
            mcp_bridge::mcp_server_path,
            mcp_bridge::mcp_ready,
            mcp_bridge::mcp_respond,
            mcp_bridge::mcp_write_file
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// WebKitGTK 2.52 segfaults while disposing the WebView when the window is
/// destroyed (`g_object_run_dispose` -> WebKit teardown). Exit before tao drops
/// the window so closing never reaches the broken teardown. Nothing needs to be
/// flushed on exit: preferences are persisted as they change.
#[cfg(target_os = "linux")]
fn close_without_teardown(event: &tauri::WindowEvent) {
    if let tauri::WindowEvent::CloseRequested { .. } = event {
        std::process::exit(0);
    }
}
