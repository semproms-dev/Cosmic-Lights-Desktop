use std::env;

fn main() {
    println!("cargo:rerun-if-changed=../src/editor/nlm/c/denoise_nlm.c");
    for key in [
        "CC",
        "CFLAGS",
        "COSMIC_NLM_OPENMP",
        "TARGET_CC",
        "HOST_CC",
    ] {
        println!("cargo:rerun-if-env-changed={key}");
    }

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let openmp = env::var("COSMIC_NLM_OPENMP")
        .map(|v| v != "0" && v.to_lowercase() != "false")
        .unwrap_or(true);

    let mut cpu = cc::Build::new();
    cpu.file("../src/editor/nlm/c/denoise_nlm.c");

    if openmp {
        if target_env == "msvc" {
            cpu.flag("/openmp"); // MSVC enlaza vcomp automáticamente
        } else if target_os == "macos" {
            // Apple clang no trae libomp: `brew install libomp`.
            cpu.flag("-Xpreprocessor").flag("-fopenmp");
            cpu.include("/opt/homebrew/opt/libomp/include") // Apple Silicon
                .include("/usr/local/opt/libomp/include"); // Intel
            println!("cargo:rustc-link-search=native=/opt/homebrew/opt/libomp/lib");
            println!("cargo:rustc-link-search=native=/usr/local/opt/libomp/lib");
            println!("cargo:rustc-link-lib=omp");
        } else {
            cpu.flag_if_supported("-fopenmp");
            if target_os == "linux" || target_os == "android" {
                // `cc` solo crea un .a: el flag de compilación NO arrastra la
                // biblioteca de runtime al enlazado final de Rust.
                println!("cargo:rustc-link-lib=gomp");
            }
        }
    }

    cpu.compile("cosmic_nlm");

    // expf/fmax/fmin viven en libm en Linux/Android.
    if target_os == "linux" || target_os == "android" {
        println!("cargo:rustc-link-lib=m");
    }

    tauri_build::build()
}
