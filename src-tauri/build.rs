fn main() {
    cc::Build::new()
        .file("../src/editor/nlm/c/denoise_nlm.c")
        .compile("cosmic_nlm");

    // expf/fmax/fmin viven en libm en Linux; en macOS/Windows no hace falta.
    #[cfg(target_os = "linux")]
    println!("cargo:rustc-link-lib=m");

    tauri_build::build()
}
