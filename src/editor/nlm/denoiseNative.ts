import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

/** Parameters for the native non-local means pass. */
export interface NativeNlmParams {
  /** Luma en un solo canal, normalizada a [0, 1]. */
  pixels: Float32Array
  width: number
  height: number
  patchRadius: number
  searchRadius: number
  /** Decay parameter in luma units: NLM_H * sigma. */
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
 * Encodes the request as a single binary buffer with a fixed header:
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
 * the full payload is an ArrayBuffer/Uint8Array, so pixels are sent
 * directly instead of being converted into a JSON array of millions of numbers.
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
 * Sends the binary request to the Rust command. Progress and cancellation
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
  // of the invoke, we forward it here too to cover that timing window.
  const onAbort = () => {
    const send = () => void invoke('nlm_cancel_native', { jobId }).catch(() => {})
    send()
    // If the abort arrives before Rust has registered the flag, the first
    // request will not find the job. A brief retry closes that timing window.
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
