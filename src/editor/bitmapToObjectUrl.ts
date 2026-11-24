/**
 * Encodes an `ImageBitmap` as a PNG blob URL for the compare slider.
 *
 * `react-compare-image` takes URLs, not bitmaps, and the bitmap being compared
 * is about to be closed by the denoiser, so it has to be encoded while it is
 * still alive. Large RAW frames are downscaled to keep the encoding quick and
 * the resulting blob small; both sides get the same cap, so the comparison
 * stays consistent.
 *
 * The caller owns the returned URL and must release it with
 * `URL.revokeObjectURL` when the comparison is no longer needed.
 */
export async function bitmapToObjectUrl(bitmap: ImageBitmap, maxSize = 2048): Promise<string> {
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('Could not get a 2D context for the comparison image')

  context.drawImage(bitmap, 0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('Canvas toBlob failed'))),
      'image/png',
    )
  })
  return URL.createObjectURL(blob)
}
