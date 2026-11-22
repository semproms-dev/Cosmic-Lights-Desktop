use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NlmRequest {
    /// f32 little-endian de un solo canal; longitud = width * height * 4.
    pub pixels: Vec<u8>,
    pub width: usize,
    pub height: usize,
    pub patch_radius: i32,
    pub search_radius: i32,
    pub h: f32,
}

unsafe extern "C" {
    fn nlm_denoise(
        src: *const f32,
        dst: *mut f32,
        height: i32,
        width: i32,
        patch_radius: i32,
        search_radius: i32,
        h: f32,
    ) -> *mut f32;
}

fn run(req: NlmRequest) -> Result<Vec<u8>, String> {
    let expected = req
        .width
        .checked_mul(req.height)
        .and_then(|n| n.checked_mul(4))
        .ok_or("image size overflow")?;

    if req.pixels.len() != expected {
        return Err(format!(
            "expected {} bytes, got {}",
            expected,
            req.pixels.len()
        ));
    }
    if req.width > i32::MAX as usize || req.height > i32::MAX as usize {
        return Err("image dimensions are too large".into());
    }
    if req.patch_radius < 0 || req.search_radius < 0 {
        return Err("patchRadius and searchRadius must be >= 0".into());
    }

    let src: Vec<f32> = req
        .pixels
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect();

    let mut dst = vec![0f32; src.len()];

    unsafe {
        nlm_denoise(
            src.as_ptr(),
            dst.as_mut_ptr(),
            req.height as i32,
            req.width as i32,
            req.patch_radius,
            req.search_radius,
            req.h,
        );
    }

    Ok(dst.into_iter().flat_map(|v| v.to_le_bytes()).collect())
}

#[tauri::command]
pub async fn nlm_denoise_native(req: NlmRequest) -> Result<tauri::ipc::Response, String> {
    let bytes = tauri::async_runtime::spawn_blocking(move || run(req))
        .await
        .map_err(|e| e.to_string())??;

    Ok(tauri::ipc::Response::new(bytes))
}
