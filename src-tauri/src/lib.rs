mod nlm;

// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/
#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|_window, _event| {
            #[cfg(target_os = "linux")]
            close_without_teardown(_event);
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            nlm::nlm_denoise_native,
            nlm::nlm_cancel_native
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
