// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(target_os = "linux")]
    disable_webkit_wasm_omg_jit();
    cosmiclights_lib::run()
}

/// WebKitGTK 2.52's optimizing WASM JIT tier (OMG) can leak native, mmap'd code
/// memory until WebKit's own MemoryPressureHandler kills the WebProcess — the
/// "Unable to shrink memory footprint ... Killed" crash seen when a mask is
/// generated after loading a large photo. Turning off just that tier keeps the
/// BBQ baseline JIT, so SIMD builds such as ONNX Runtime's WASM still work and
/// inference stays fast. Disabling BBQ as well would force the IPInt
/// interpreter, which in 2.52 needs `JSC_useWasmIPIntSIMD=true` and is ~20x
/// slower here; `JSC_useJIT=false` would be even worse.
///
/// The variable is read by every WebKitWebProcess we spawn, so it must be set
/// before Tauri starts. An explicit value from the launcher always wins.
#[cfg(target_os = "linux")]
fn disable_webkit_wasm_omg_jit() {
    let name = "JSC_useOMGJIT";
    if std::env::var_os(name).is_none() {
        // SAFETY: main() runs before Tauri, WebKit or any other thread is
        // started, so no other thread can read the environment concurrently.
        unsafe { std::env::set_var(name, "false") }
    }
}
