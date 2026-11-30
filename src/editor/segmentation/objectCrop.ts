import type { MaskAlpha, ModelPrompt } from './types'

/**
 * Builds a crop around the user's prompt for the lightweight Linux object
 * selection path. The crop is the same part of the photo at every resolution;
 * U²-Netp then treats the clicked object as the salient foreground.
 */
export async function createObjectCrop(
  bitmap: ImageBitmap,
  prompt: ModelPrompt,
  outputSize: number,
): Promise<{ bitmap: ImageBitmap; bounds: { x: number; y: number; width: number; height: number } }> {
  const { width, height } = bitmap
  let x0: number
  let y0: number
  let x1: number
  let y1: number

  if (prompt.box !== null) {
    const box = prompt.box
    const padX = (box.x1 - box.x0) * 0.2
    const padY = (box.y1 - box.y0) * 0.2
    x0 = box.x0 - padX
    y0 = box.y0 - padY
    x1 = box.x1 + padX
    y1 = box.y1 + padY
  } else {
    const point = prompt.points.find((candidate) => candidate.label === 1) ?? prompt.points[0]
    if (point === undefined) throw new Error('Object selection needs a point or a box')
    const cropWidth = 0.6
    const cropHeight = 0.6
    x0 = point.x - cropWidth / 2
    y0 = point.y - cropHeight / 2
    x1 = x0 + cropWidth
    y1 = y0 + cropHeight
  }

  // Keep the crop within the photo while preserving its intended size where
  // possible. Clamping each edge independently would shrink it near borders.
  const cropWidth = Math.min(1, Math.max(0.12, x1 - x0))
  const cropHeight = Math.min(1, Math.max(0.12, y1 - y0))
  x0 = Math.min(1 - cropWidth, Math.max(0, x0))
  y0 = Math.min(1 - cropHeight, Math.max(0, y0))
  x1 = x0 + cropWidth
  y1 = y0 + cropHeight

  const sx = Math.max(0, Math.floor(x0 * width))
  const sy = Math.max(0, Math.floor(y0 * height))
  const sw = Math.max(1, Math.min(width - sx, Math.ceil(x1 * width) - sx))
  const sh = Math.max(1, Math.min(height - sy, Math.ceil(y1 * height) - sy))
  const bounds = { x: sx / width, y: sy / height, width: sw / width, height: sh / height }
  const cropped = await createImageBitmap(bitmap, sx, sy, sw, sh, {
    resizeWidth: outputSize,
    resizeHeight: outputSize,
    resizeQuality: 'high',
  })
  return { bitmap: cropped, bounds }
}

/** Places the crop's alpha back into a frame-sized mask texture. */
export function placeObjectCropAlpha(
  crop: MaskAlpha,
  bounds: { x: number; y: number; width: number; height: number },
  outputSize: number,
): MaskAlpha {
  const data = new Uint8Array(outputSize * outputSize)
  const left = Math.max(0, Math.floor(bounds.x * outputSize))
  const top = Math.max(0, Math.floor(bounds.y * outputSize))
  const right = Math.min(outputSize, Math.ceil((bounds.x + bounds.width) * outputSize))
  const bottom = Math.min(outputSize, Math.ceil((bounds.y + bounds.height) * outputSize))
  const spanX = bounds.width * outputSize
  const spanY = bounds.height * outputSize

  for (let y = top; y < bottom; y++) {
    const v = Math.min(1, Math.max(0, (y + 0.5 - bounds.y * outputSize) / spanY))
    const sourceY = Math.min(crop.height - 1, Math.floor(v * crop.height))
    for (let x = left; x < right; x++) {
      const u = Math.min(1, Math.max(0, (x + 0.5 - bounds.x * outputSize) / spanX))
      const sourceX = Math.min(crop.width - 1, Math.floor(u * crop.width))
      data[y * outputSize + x] = crop.data[sourceY * crop.width + sourceX] ?? 0
    }
  }
  return { data, width: outputSize, height: outputSize, unpackFlipY: crop.unpackFlipY }
}
