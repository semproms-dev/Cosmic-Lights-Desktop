import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

/** Parámetros para el pase nativo de non-local means. */
export interface NativeNlmParams {
  /** Luma en un solo canal, normalizada a [0, 1]. */
  pixels: Float32Array
  width: number
  height: number
  patchRadius: number
  searchRadius: number
  /** Parámetro de decaimiento en unidades de luma: NLM_H * sigma. */
  h: number
  /** Sigma de ruido medida, en unidades de luma. */
  sigma: number
}

/** Mensaje emitido por Rust a medida que avanza el filtro. */
export interface NlmProgress {
  jobId: number
  percent: number
}

const HEADER_BYTES = 36
const MAGIC = 0x4e4c_4d31 // "NLM1"
let nextJobId = 0

const aborted = (): DOMException => new DOMException('Denoise aborted', 'AbortError')

/** Reinterpreta un Float32Array como bytes sin copiar. */
export function f32ToBytes(values: Float32Array): Uint8Array {
  return new Uint8Array(values.buffer, values.byteOffset, values.byteLength)
}

/**
 * Codifica la petición como un único buffer binario con una cabecera fija:
 *
 *   0  magic "NLM1"
 *   4  width          u32
 *   8  height         u32
 *  12  patchRadius    u32
 *  16  searchRadius   u32
 *  20  h              f32
 *  24  sigma          f32
 *  28  pixelFormat    u32 (0 = f32 little-endian)
 *  32  jobId          u32
 *
 * Tauri serializa el payload de `invoke` con `JSON.stringify` salvo que el
 * payload completo sea un ArrayBuffer/Uint8Array, así que los píxeles van
 * directamente y sin convertirse en un array JSON de millones de números.
 */
function encodeRequest(params: NativeNlmParams, jobId: number): Uint8Array {
  const pixels = f32ToBytes(params.pixels)
  const buffer = new ArrayBuffer(HEADER_BYTES + pixels.byteLength)
  const view = new DataView(buffer)

  view.setUint32(0, MAGIC, true)
  view.setUint32(4, params.width, true)
  view.setUint32(8, params.height, true)
  view.setUint32(12, params.patchRadius, true)
  view.setUint32(16, params.searchRadius, true)
  view.setFloat32(20, params.h, true)
  view.setFloat32(24, params.sigma, true)
  view.setUint32(28, 0, true)
  view.setUint32(32, jobId, true)

  new Uint8Array(buffer, HEADER_BYTES).set(pixels)
  return new Uint8Array(buffer)
}

/**
 * Envía la petición binaria al command de Rust. El progreso y la cancelación
 * usan canales separados para que el payload pueda ser 100 % binario.
 */
export async function denoiseNlmNative(
  params: NativeNlmParams,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<Float32Array> {
  if (signal?.aborted) throw aborted()

  const jobId = ++nextJobId
  const unlisten = onProgress
    ? await listen<NlmProgress>('nlm-progress', (event) => {
        if (event.payload.jobId === jobId) onProgress(event.payload.percent)
      })
    : null

  // Rust registra la bandera antes de lanzar el hilo; si el abort llega antes
  // del invoke, lo reenviamos aquí también para cubrir esa ventana.
  const onAbort = () => {
    const send = () => void invoke('nlm_cancel_native', { jobId }).catch(() => {})
    send()
    // Si el abort llega mientras Rust aún no ha registrado la bandera, el primer
    // envío no encuentra el job. Un reintento breve cierra esa ventana.
    setTimeout(send, 50)
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  try {
    if (signal?.aborted) onAbort()
    const buffer = await invoke<ArrayBuffer>('nlm_denoise_native', encodeRequest(params, jobId))
    if (signal?.aborted) throw aborted()
    return new Float32Array(buffer)
  } finally {
    signal?.removeEventListener('abort', onAbort)
    unlisten?.()
  }
}
