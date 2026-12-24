import { CHROMA_EDGE_SIGMA, colorNoiseRadius, colorSliderFromSigma } from '../noise'
import { lumaBinIndex, NOISE_LUMA_BINS } from '../noiseEstimate'
import { NLM_H, NLM_PATCH_RADIUS, NLM_SEARCH_RADIUS } from '../nlm'
import { denoiseNlmNative } from './denoiseNative'

const LUMA_R = 0.2126
const LUMA_G = 0.7152
const LUMA_B = 0.0722

const ROWS_PER_CHUNK = 64
/** Edge guard LUT resolution: error < 1e-4 across the entire curve. */
const EDGE_LUT_SIZE = 1024

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)
const clampIndex = (value: number, high: number): number =>
  value < 0 ? 0 : value > high ? high : value
const throwIfAborted = (signal?: AbortSignal): void => {
  if (signal?.aborted) throw new DOMException('Denoise aborted', 'AbortError')
}

/** Cede el hilo lo justo para que React pinte y la ventana siga respondiendo. */
const nextFrame = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => resolve()))
const yieldToUI = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

/** Color noise measurement paired with the luminance σ of the native pass. */
export interface ChromaDenoiseOptions {
  /** σ del ruido de color medido, en unidades Cb/Cr (0..1). 0 desactiva el pase. */
  sigma: number
  /** Multiplicadores de ruido por banda de brillo, de `lumaShapeCurve`. */
  lumaShape?: number[]
}

/**
 * Runs the native NLM filter on the open image and also denoises chroma.
 *
 * El C recibe una sola banda de luminancia: calculamos la luma, la filtramos y
 * we reconstruct each pixel from (Y, Cb, Cr). Filtering only Y with a shared `delta`
 * was mathematically color-neutral: `Cb' = (B+Δ) - (Y+Δ) = Cb`, so
 * color speckles remained untouched. Here, Cb and Cr go through a
 * bilateral separable con guarda de borde por luma — el mismo espacio y la
 * misma idea que `glsl/chunks/ycc.glsl` y `glsl/denoise.frag.glsl` — y Y se
 * reconstructed using the shader’s invertible definition, so changing the
 * color no puede cambiar el brillo.
 *
 * Los bucles van por franjas y ceden el hilo entre ellas: en fotos grandes, un
 * single loop blocked the UI. `signal` lets the operation stop at
 * cualquier fase.
 */
export async function denoiseBitmap(
  bitmap: ImageBitmap,
  sigma: number,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
  chroma?: ChromaDenoiseOptions,
): Promise<ImageBitmap> {
  onProgress?.(0)
  // Sin este frame el navegador no pinta "Denoiseando…" hasta que acaba todo el
  // synchronous canvas work, making the button appear unresponsive.
  await nextFrame()
  throwIfAborted(signal)

  // Un nivel de 8 bits es el suelo representable: por debajo el ruido no existe
  // en la imagen que realmente estamos filtrando.
  const safeSigma = Math.max(sigma, 1 / 255)
  const { width, height } = bitmap
  const pixels = width * height
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2D canvas context unavailable')

  ctx.drawImage(bitmap, 0, 0)
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  const luma = new Float32Array(pixels)

  // --- RGB -> Y decomposition (Cb and Cr are derived on demand in the H pass) ---
  for (let y0 = 0; y0 < height; y0 += ROWS_PER_CHUNK) {
    throwIfAborted(signal)
    const y1 = Math.min(height, y0 + ROWS_PER_CHUNK)
    for (let y = y0; y < y1; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        const i = row + x
        const offset = i * 4
        const r = data[offset] / 255
        const g = data[offset + 1] / 255
        const b = data[offset + 2] / 255
        luma[i] = LUMA_R * r + LUMA_G * g + LUMA_B * b
      }
    }
    onProgress?.(1 + Math.round((y1 / height) * 4))
    await yieldToUI()
  }

  const denoised = await denoiseNlmNative(
    {
      pixels: luma,
      width,
      height,
      patchRadius: NLM_PATCH_RADIUS,
      searchRadius: NLM_SEARCH_RADIUS,
      h: NLM_H * safeSigma,
      sigma: safeSigma,
    },
    (percent) => onProgress?.(5 + Math.round(percent * 0.72)),
    signal,
  )
  throwIfAborted(signal)

  // The radius is derived from the same calibration as the `colorNoise` slider, so
  // que el filtro nativo y el preview WebGL pidan la misma dosis ante la misma
  // measurement. The minimum of 3 matters: the estimate uses the 25th percentile of each
  // window, so an isolated hot pixel does not raise it; with radius 1 that
  // pixel survives almost untouched (measured: 249/255 in a synthetic test).
  const chromaSigma = chroma?.sigma ?? 0
  const chromaRadius =
    Number.isFinite(chromaSigma) && chromaSigma > 0
      ? Math.max(3, Math.round(colorNoiseRadius(colorSliderFromSigma(chromaSigma))))
      : 0

  // LUTs: el peso espacial depende solo del desplazamiento y el de borde solo de
  // the brightness range. Computing `exp` per tap would make the chroma pass prohibitively
  // expensive on large photos; with LUTs, each tap takes one multiply and one add.
  let spatialWeights: Float32Array | null = null
  let edgeLuts: Float32Array[] | null = null
  let tmpCb: Float32Array | null = null
  let tmpCr: Float32Array | null = null

  if (chromaRadius > 0) {
    const spatialSigma = Math.max(chromaRadius / 3, 1e-4)
    const twoSpatial = 2 * spatialSigma * spatialSigma
    spatialWeights = new Float32Array(2 * chromaRadius + 1)
    for (let k = -chromaRadius; k <= chromaRadius; k++) {
      spatialWeights[k + chromaRadius] = Math.exp(-(k * k) / twoSpatial)
    }

    edgeLuts = []
    for (let bin = 0; bin < NOISE_LUMA_BINS; bin++) {
      const edge = Math.max(CHROMA_EDGE_SIGMA * (chroma?.lumaShape?.[bin] ?? 1), 1e-4)
      const twoEdge = 2 * edge * edge
      const lut = new Float32Array(EDGE_LUT_SIZE)
      for (let s = 0; s < EDGE_LUT_SIZE; s++) {
        const d = (2 * s) / (EDGE_LUT_SIZE - 1) - 1
        lut[s] = Math.exp(-(d * d) / twoEdge)
      }
      edgeLuts.push(lut)
    }
    tmpCb = new Float32Array(pixels)
    tmpCr = new Float32Array(pixels)
  }

  const edgeIndex = (dy: number): number => {
    if (dy <= -1) return 0
    if (dy >= 1) return EDGE_LUT_SIZE - 1
    return ((dy + 1) * 0.5 * (EDGE_LUT_SIZE - 1)) | 0
  }

  // --- Pase horizontal de Cb/Cr sobre el RGB original ------------------------
  if (spatialWeights && edgeLuts && tmpCb && tmpCr) {
    const sw = spatialWeights
    const luts = edgeLuts
    for (let y0 = 0; y0 < height; y0 += ROWS_PER_CHUNK) {
      throwIfAborted(signal)
      const y1 = Math.min(height, y0 + ROWS_PER_CHUNK)
      for (let y = y0; y < y1; y++) {
        const row = y * width
        for (let x = 0; x < width; x++) {
          const i = row + x
          const centre = luma[i]
          const lut = luts[lumaBinIndex(centre)]
          let sumCb = 0
          let sumCr = 0
          let total = 0
          for (let k = -chromaRadius; k <= chromaRadius; k++) {
            const j = row + clampIndex(x + k, width - 1)
            const neighbourLuma = luma[j]
            const w = sw[k + chromaRadius] * lut[edgeIndex(neighbourLuma - centre)]
            // Mismo par opponent que el shader: Cb = B - Y, Cr = R - Y.
            sumCb += (data[j * 4 + 2] / 255 - neighbourLuma) * w
            sumCr += (data[j * 4] / 255 - neighbourLuma) * w
            total += w
          }
          // The center tap has a weight of 1, so `total` is never 0.
          tmpCb[i] = sumCb / total
          tmpCr[i] = sumCr / total
        }
      }
      onProgress?.(78 + Math.round((y1 / height) * 8))
      await yieldToUI()
    }
  }

  // --- Vertical pass + Y/Cb/Cr -> RGB reconstruction --------------------------
  // El resultado del pase H ya no se necesita como fuente cuando se reconstruye,
  // so we can write directly to `data` and save two more buffers.
  for (let y0 = 0; y0 < height; y0 += ROWS_PER_CHUNK) {
    throwIfAborted(signal)
    const y1 = Math.min(height, y0 + ROWS_PER_CHUNK)
    for (let y = y0; y < y1; y++) {
      const row = y * width
      for (let x = 0; x < width; x++) {
        const i = row + x
        const offset = i * 4
        const filteredY = clamp01(denoised[i])

        let cb: number
        let cr: number
        if (spatialWeights && edgeLuts && tmpCb && tmpCr) {
          const centre = luma[i]
          const lut = edgeLuts[lumaBinIndex(centre)]
          let sumCb = 0
          let sumCr = 0
          let total = 0
          for (let k = -chromaRadius; k <= chromaRadius; k++) {
            const j = clampIndex(y + k, height - 1) * width + x
            const w = spatialWeights[k + chromaRadius] * lut[edgeIndex(luma[j] - centre)]
            sumCb += tmpCb[j] * w
            sumCr += tmpCr[j] * w
            total += w
          }
          cb = sumCb / total
          cr = sumCr / total
        } else {
          // Without a chroma measurement, preserve the previous behavior, but
          // reconstruct from Y/Cb/Cr so the result remains identical.
          cb = data[offset + 2] / 255 - luma[i]
          cr = data[offset] / 255 - luma[i]
        }

        // Exact inverse of the shader. Green is solved from the definition of
        // luma instead of being filtered, so the color pass does not alter brightness.
        const r = filteredY + cr
        const b = filteredY + cb
        const g = (filteredY - LUMA_R * r - LUMA_B * b) / LUMA_G
        data[offset] = Math.round(clamp01(r) * 255)
        data[offset + 1] = Math.round(clamp01(g) * 255)
        data[offset + 2] = Math.round(clamp01(b) * 255)
        // El canal alfa no se toca: el denoise no cambia la transparencia.
      }
    }
    if (spatialWeights) onProgress?.(86 + Math.round((y1 / height) * 9))
    else onProgress?.(95 + Math.round((y1 / height) * 4))
    await yieldToUI()
  }

  throwIfAborted(signal)
  ctx.putImageData(imageData, 0, 0)
  const result = await createImageBitmap(canvas)
  onProgress?.(100)
  return result
}
