import { invoke } from '@tauri-apps/api/core'

/** Parámetros para el pase nativo de non-local means. */
export interface NativeNlmParams {
  /** Float32 little-endian de un solo canal; longitud = width * height * 4. */
  pixels: Uint8Array
  width: number
  height: number
  patchRadius: number
  searchRadius: number
  h: number
}

/** Reinterpreta un Float32Array como bytes sin copiar. */
export function f32ToBytes(values: Float32Array): Uint8Array {
  return new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
}

/**
 * Llama al command de Rust que envuelve `nlm_denoise` de denoise_nlm.c.
 * Devuelve la imagen filtrada como Float32Array en el mismo orden row-major.
 */
export async function denoiseNlmNative(params: NativeNlmParams): Promise<Float32Array> {
  // El command de Rust recibe un único argumento llamado `req`, así que Tauri
  // espera el payload envuelto bajo esa clave.
  const buffer = await invoke<ArrayBuffer>('nlm_denoise_native', { req: { ...params } })
  return new Float32Array(buffer)
}
