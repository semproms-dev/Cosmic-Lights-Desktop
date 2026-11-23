import { CHROMA_EDGE_SIGMA, colorNoiseRadius, colorSliderFromSigma } from '../noise'
import { lumaBinIndex, NOISE_LUMA_BINS } from '../noiseEstimate'
import { NLM_H, NLM_PATCH_RADIUS, NLM_SEARCH_RADIUS } from '../nlm'
import { denoiseNlmNative } from './denoiseNative'

const LUMA_R = 0.2126
const LUMA_G = 0.7152
const LUMA_B = 0.0722

const ROWS_PER_CHUNK = 64
/** Resolución de la LUT de la guarda de borde: error < 1e-4 en toda la curva. */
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

/** Medición de ruido de color que acompaña a la σ de luminancia del pase nativo. */
export interface ChromaDenoiseOptions {
  /** σ del ruido de color medido, en unidades Cb/Cr (0..1). 0 desactiva el pase. */
  sigma: number
  /** Multiplicadores de ruido por banda de brillo, de `lumaShapeCurve`. */
  lumaShape?: number[]
}

/**
 * Pasa el filtro NLM nativo sobre la imagen abierta y limpia además el croma.
 *
 * El C recibe una sola banda de luminancia: calculamos la luma, la filtramos y
 * reconstruimos cada píxel desde (Y, Cb, Cr). Filtrar solo Y con un `delta`
 * compartido era matemáticamente neutro en color: `Cb' = (B+Δ) - (Y+Δ) = Cb`, así
 * que los puntos de color sobrevivían enteros. Aquí Cb y Cr pasan por un
 * bilateral separable con guarda de borde por luma — el mismo espacio y la
 * misma idea que `glsl/chunks/ycc.glsl` y `glsl/denoise.frag.glsl` — y Y se
 * reconstruye con la definición invertible del shader, de modo que tocar el
 * color no puede cambiar el brillo.
 *
 * Los bucles van por franjas y ceden el hilo entre ellas: en fotos grandes, un
 * bucle único bloqueaba la interfaz. `signal` permite detener la operación en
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
  // trabajo síncrono del canvas, y parece que el botón no ha respondido.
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

  // --- Descomposición RGB -> Y (Cb y Cr se derivan bajo demanda en el pase H) ---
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

  // El radio se deriva de la misma calibración que el slider `colorNoise`, para
  // que el filtro nativo y el preview WebGL pidan la misma dosis ante la misma
  // medición. El suelo de 3 importa: la estimación usa el percentil 25 de cada
  // ventana, así que un píxel caliente aislado no la eleva; con radio 1 ese
  // punto sobrevive casi entero (medido: 249/255 en una prueba sintética).
  const chromaSigma = chroma?.sigma ?? 0
  const chromaRadius =
    Number.isFinite(chromaSigma) && chromaSigma > 0
      ? Math.max(3, Math.round(colorNoiseRadius(colorSliderFromSigma(chromaSigma))))
      : 0

  // LUTs: el peso espacial depende solo del desplazamiento y el de borde solo de
  // la banda de brillo. Calcular `exp` por tap haría el pase de croma prohibitivo
  // en fotos grandes; con LUTs cada tap es una multiplicación y una suma.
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
          // El tap central pesa 1, así que `total` nunca es 0.
          tmpCb[i] = sumCb / total
          tmpCr[i] = sumCr / total
        }
      }
      onProgress?.(78 + Math.round((y1 / height) * 8))
      await yieldToUI()
    }
  }

  // --- Pase vertical + reconstrucción Y/Cb/Cr -> RGB --------------------------
  // El resultado del pase H ya no se necesita como fuente cuando se reconstruye,
  // así que podemos escribir directamente en `data` y ahorrar dos buffers más.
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
          // Sin medición de croma: conservamos el comportamiento anterior, pero
          // reconstruyendo desde Y/Cb/Cr para que el resultado sea idéntico.
          cb = data[offset + 2] / 255 - luma[i]
          cr = data[offset] / 255 - luma[i]
        }

        // Inversa exacta del shader. Green se resuelve desde la definición de
        // luma en lugar de filtrarse: así el pase de color no altera el brillo.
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
