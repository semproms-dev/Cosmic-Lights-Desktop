use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex};

use serde::Serialize;
use tauri::{
    Emitter,
    ipc::{InvokeBody, Request, Response},
};

const MAGIC: u32 = 0x4e4c_4d31; // "NLM1"
const HEADER_BYTES: usize = 36;

/// Banderas de cancelación vivas, indexadas por el `jobId` que envía el frontend.
static CANCEL_FLAGS: LazyLock<Mutex<HashMap<u32, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NlmProgress {
    pub job_id: u32,
    pub percent: u8,
}

/// El C devuelve 1 para continuar y 0 para detenerse.
type ProgressCallback = unsafe extern "C" fn(*mut c_void, i32) -> i32;

/// Estado que el callback comparte con el hilo que ejecuta el C.
struct ProgressContext {
    app: tauri::AppHandle,
    cancelled: Arc<AtomicBool>,
    job_id: u32,
    last_percent: i32,
}

/// Lo llama el C en cada fila, desde el hilo de `spawn_blocking`.
unsafe extern "C" fn report_progress(user_data: *mut c_void, percent: i32) -> i32 {
    if user_data.is_null() {
        return 1;
    }
    // SAFETY: `user_data` apunta al `ProgressContext` que `run` mantiene vivo en
    // su stack mientras el C ejecuta el filtro en este mismo hilo.
    let ctx = unsafe { &mut *(user_data as *mut ProgressContext) };
    if ctx.cancelled.load(Ordering::Relaxed) {
        return 0;
    }
    let percent = percent.clamp(0, 100);
    // El C avisa por fila para que la cancelación sea inmediata; solo emitimos
    // al frontend cuando cambia el entero, como máximo 101 eventos.
    if percent > ctx.last_percent {
        ctx.last_percent = percent;
        let _ = ctx.app.emit(
            "nlm-progress",
            NlmProgress {
                job_id: ctx.job_id,
                percent: percent as u8,
            },
        );
    }
    1
}

unsafe extern "C" {
    fn nlm_denoise_with_progress(
        src: *const f32,
        dst: *mut f32,
        height: i32,
        width: i32,
        patch_radius: i32,
        search_radius: i32,
        h: f32,
        sigma: f32,
        progress: Option<ProgressCallback>,
        user_data: *mut c_void,
    ) -> *mut f32;
}

#[derive(Debug)]
struct Params {
    job_id: u32,
    width: usize,
    height: usize,
    patch_radius: i32,
    search_radius: i32,
    h: f32,
    sigma: f32,
}

fn u32_at(bytes: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
}

fn f32_at(bytes: &[u8], offset: usize) -> f32 {
    f32::from_le_bytes(bytes[offset..offset + 4].try_into().unwrap())
}

/// Parsea la cabecera binaria y convierte los píxeles a `f32`.
fn parse_request(body: &[u8]) -> Result<(Params, Vec<f32>), String> {
    if body.len() < HEADER_BYTES {
        return Err(format!("expected at least {HEADER_BYTES} bytes, got {}", body.len()));
    }
    if u32_at(body, 0) != MAGIC {
        return Err("invalid NLM request magic".into());
    }
    if u32_at(body, 28) != 0 {
        return Err("unsupported pixel format; expected f32 little-endian".into());
    }

    let params = Params {
        job_id: u32_at(body, 32),
        width: u32_at(body, 4) as usize,
        height: u32_at(body, 8) as usize,
        patch_radius: u32_at(body, 12) as i32,
        search_radius: u32_at(body, 16) as i32,
        h: f32_at(body, 20),
        sigma: f32_at(body, 24),
    };

    let pixels = body.len() - HEADER_BYTES;
    let expected = params
        .width
        .checked_mul(params.height)
        .and_then(|n| n.checked_mul(4))
        .ok_or("image size overflow")?;
    if pixels != expected {
        return Err(format!("expected {expected} pixel bytes, got {pixels}"));
    }
    if params.width > i32::MAX as usize || params.height > i32::MAX as usize {
        return Err("image dimensions are too large".into());
    }
    if params.patch_radius < 0 || params.search_radius < 0 {
        return Err("patchRadius and searchRadius must be >= 0".into());
    }
    if !params.sigma.is_finite() || params.sigma < 0.0 {
        return Err("sigma must be a finite value >= 0".into());
    }

    let src: Vec<f32> = body[HEADER_BYTES..]
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
        .collect();

    Ok((params, src))
}

fn run(
    params: Params,
    src: Vec<f32>,
    app: &tauri::AppHandle,
    cancelled: &Arc<AtomicBool>,
) -> Result<Vec<u8>, String> {
    let mut dst = vec![0f32; src.len()];
    let mut ctx = ProgressContext {
        app: app.clone(),
        cancelled: Arc::clone(cancelled),
        job_id: params.job_id,
        last_percent: -1,
    };

    unsafe {
        nlm_denoise_with_progress(
            src.as_ptr(),
            dst.as_mut_ptr(),
            params.height as i32,
            params.width as i32,
            params.patch_radius,
            params.search_radius,
            params.h,
            params.sigma,
            Some(report_progress),
            &mut ctx as *mut ProgressContext as *mut c_void,
        );
    }

    Ok(dst.into_iter().flat_map(|v| v.to_le_bytes()).collect())
}

#[tauri::command]
pub async fn nlm_denoise_native(
    req: Request<'_>,
    app: tauri::AppHandle,
) -> Result<Response, String> {
    // Copiamos el cuerpo antes del await para no retener un préstamo de `req`.
    let body = match req.body() {
        InvokeBody::Raw(bytes) => bytes.clone(),
        InvokeBody::Json(_) => return Err("expected a raw binary payload".into()),
    };
    let (params, src) = parse_request(&body)?;
    let job_id = params.job_id;

    // Registramos la bandera antes de lanzar el trabajo para que un `cancel`
    // que llegue justo después del invoke no se pierda por una carrera.
    let flag = Arc::new(AtomicBool::new(false));
    CANCEL_FLAGS.lock().unwrap().insert(job_id, Arc::clone(&flag));

    let app_handle = app.clone();
    let result =
        tauri::async_runtime::spawn_blocking(move || run(params, src, &app_handle, &flag)).await;

    CANCEL_FLAGS.lock().unwrap().remove(&job_id);

    let bytes = result.map_err(|e| e.to_string())??;
    Ok(Response::new(bytes))
}

/// Marca un trabajo para que el C corte en la próxima fila. No-op si ya acabó.
#[tauri::command]
pub fn nlm_cancel_native(job_id: u32) {
    if let Some(flag) = CANCEL_FLAGS.lock().unwrap().get(&job_id) {
        flag.store(true, Ordering::Relaxed);
    }
}
