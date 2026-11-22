import { NLM_H, NLM_PATCH_RADIUS, NLM_SEARCH_RADIUS } from '../nlm'
import { denoiseNlmNative, f32ToBytes } from './denoiseNative'

const LUMA_R = 0.2126
const LUMA_G = 0.7152
const LUMA_B = 0.0722

const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)

/**
 * Pasa el filtro NLM nativo sobre la imagen abierta.
 *
 * El C recibe una sola banda de luminancia, así que calculamos la luma, la
 * filtramos y reescalamos cada píxel RGB por la relación nueva/vieja. Eso conserva
 * el color y evita llamar al command tres veces.
 */
export async function denoiseBitmap(bitmap: ImageBitmap): Promise<ImageBitmap> {
  const { width, height } = bitmap
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('2D canvas context unavailable')

  ctx.drawImage(bitmap, 0, 0)
  const imageData = ctx.getImageData(0, 0, width, height)
  const data = imageData.data
  const pixels = width * height
  const luma = new Float32Array(pixels)

  for (let i = 0; i < pixels; i++) {
    const offset = i * 4
    luma[i] =
      (LUMA_R * data[offset] + LUMA_G * data[offset + 1] + LUMA_B * data[offset + 2]) / 255
  }

  const denoised = await denoiseNlmNative({
    pixels: f32ToBytes(luma),
    width,
    height,
    patchRadius: NLM_PATCH_RADIUS,
    searchRadius: NLM_SEARCH_RADIUS,
    h: NLM_H,
  })

  for (let i = 0; i < pixels; i++) {
    const offset = i * 4
    const before = luma[i]
    const scale = before > 1e-4 ? clamp01(denoised[i]) / before : 1

    data[offset] = Math.round(clamp01((data[offset] / 255) * scale) * 255)
    data[offset + 1] = Math.round(clamp01((data[offset + 1] / 255) * scale) * 255)
    data[offset + 2] = Math.round(clamp01((data[offset + 2] / 255) * scale) * 255)
    // El canal alfa no se toca: el denoise no cambia la transparencia.
  }

  ctx.putImageData(imageData, 0, 0)
  return createImageBitmap(canvas)
}
