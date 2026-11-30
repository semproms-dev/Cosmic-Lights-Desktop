use std::env;
use std::path::Path;
use std::process::Command;

/// Prefijo de Homebrew para libomp. Se puede fijar desde CI con LIBOMP_PREFIX;
/// en local se deduce con `brew --prefix libomp`, que apunta al prefijo
/// correcto según la arquitectura del runner, sin rutas hardcodeadas.
fn libomp_prefix() -> Option<String> {
    if let Ok(prefix) = env::var("LIBOMP_PREFIX") {
        let prefix = prefix.trim();
        if !prefix.is_empty() {
            return Some(prefix.to_string());
        }
    }

    let output = Command::new("brew").args(["--prefix", "libomp"]).output().ok()?;
    if !output.status.success() {
        return None;
    }
    let prefix = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!prefix.is_empty()).then_some(prefix)
}

fn main() {
    println!("cargo:rerun-if-changed=../src/editor/nlm/c/denoise_nlm.c");
    for key in [
        "CC",
        "CFLAGS",
        "COSMIC_NLM_OPENMP",
        "TARGET_CC",
        "HOST_CC",
        "LIBOMP_PREFIX",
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
            if let Some(prefix) = libomp_prefix() {
                let prefix = Path::new(&prefix);
                cpu.include(prefix.join("include"));
                println!("cargo:rustc-link-search=native={}", prefix.join("lib").display());
            } else {
                println!(
                    "cargo:warning=libomp not found; set LIBOMP_PREFIX or run `brew install libomp`"
                );
            }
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
