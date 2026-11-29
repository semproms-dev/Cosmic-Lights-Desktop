import { U2NETP_INPUT_SIZE } from './types'

const CHANNELS = 3
const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const

/** Converts RGBA canvas pixels to the RGB, NCHW tensor expected by U²-Netp. */
export function u2netpInputFromRgba(rgba: Uint8ClampedArray): Float32Array {
  const pixels = U2NETP_INPUT_SIZE * U2NETP_INPUT_SIZE
  if (rgba.length !== pixels * 4) {
    throw new Error(`U²-Netp expected ${pixels * 4} RGBA bytes, received ${rgba.length}`)
  }

  let maxValue = 0
  for (let pixel = 0; pixel < pixels; pixel++) {
    const offset = pixel * 4
    maxValue = Math.max(maxValue, rgba[offset], rgba[offset + 1], rgba[offset + 2])
  }
  const divisor = Math.max(maxValue, 1)
  const input = new Float32Array(CHANNELS * pixels)
  for (let pixel = 0; pixel < pixels; pixel++) {
    const offset = pixel * 4
    input[pixel] = (rgba[offset] / divisor - MEAN[0]) / STD[0]
    input[pixels + pixel] = (rgba[offset + 1] / divisor - MEAN[1]) / STD[1]
    input[pixels * 2 + pixel] = (rgba[offset + 2] / divisor - MEAN[2]) / STD[2]
  }
  return input
}

/**
 * Averages U²-Netp's side outputs into one saliency map and converts it to mask
 * alpha.
 *
 * The ONNX graph exposes seven `[1,1,320,320]` predictions — one per decoder
 * depth — and they are *not* alternatives to pick from: U-Net's paper fuses all
 * of them by averaging before thresholding. Taking the first (shallowest) one
 * alone loses the coarse, whole-subject signal and leaves a patchy mask.
 */
export function u2netpOutputToAlpha(outputs: Float32Array[]): Uint8Array {
  const pixels = U2NETP_INPUT_SIZE * U2NETP_INPUT_SIZE
  if (outputs.length === 0) {
    throw new Error('U²-Netp returned no saliency outputs')
  }
  for (const [index, values] of outputs.entries()) {
    if (values.length < pixels) {
      throw new Error(`U²-Netp output ${index} is too short: got ${values.length}, expected ${pixels}`)
    }
  }

  const saliency = new Float32Array(pixels)
  const weight = 1 / outputs.length
  for (const values of outputs) {
    for (let pixel = 0; pixel < pixels; pixel++) {
      saliency[pixel] += values[pixel] * weight
    }
  }

  let minimum = Infinity
  let maximum = -Infinity
  for (let pixel = 0; pixel < pixels; pixel++) {
    minimum = Math.min(minimum, saliency[pixel])
    maximum = Math.max(maximum, saliency[pixel])
  }

  const range = maximum - minimum
  const alpha = new Uint8Array(pixels)
  if (!Number.isFinite(range) || range <= 1e-8) return alpha
  // The input tensor is built from top-down ImageData in row-major order; the
  // ONNX output uses that same spatial order. Keep it unchanged here and let
  // the renderer perform the shared WebGL texture row conversion.
  // TODO(manual): Confirm this mapping visually in Linux/Tauri using an
  // asymmetric subject near the top of the frame.
  for (let pixel = 0; pixel < pixels; pixel++) {
    alpha[pixel] = Math.round(((saliency[pixel] - minimum) / range) * 255)
  }

  return alpha
}
