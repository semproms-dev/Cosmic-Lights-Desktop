import { HISTOGRAM_BINS } from './histogram'

export interface ColorHistogram {
  red: number[]
  green: number[]
  blue: number[]
  luminance: number[]
}

export function histogramFromRgba(rgba: Uint8Array, width: number, height: number): ColorHistogram | null {
  if (width < 1 || height < 1 || rgba.length < width * height * 4) return null
  const red = new Array<number>(HISTOGRAM_BINS).fill(0)
  const green = new Array<number>(HISTOGRAM_BINS).fill(0)
  const blue = new Array<number>(HISTOGRAM_BINS).fill(0)
  const luminance = new Array<number>(HISTOGRAM_BINS).fill(0)
  for (let i = 0; i < width * height * 4; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
    red[r]++
    green[g]++
    blue[b]++
    luminance[Math.min(255, (0.2126 * r + 0.7152 * g + 0.0722 * b) | 0)]++
  }
  return { red, green, blue, luminance }
}

/** Measures the four display channels from an RGBA frame using a bounded pixel grid. */
export function computeColorHistogram(rgba: Uint8ClampedArray, width: number, height: number): ColorHistogram | null {
  if (width < 1 || height < 1 || rgba.length < width * height * 4) return null
  const red = new Array<number>(HISTOGRAM_BINS).fill(0)
  const green = new Array<number>(HISTOGRAM_BINS).fill(0)
  const blue = new Array<number>(HISTOGRAM_BINS).fill(0)
  const luminance = new Array<number>(HISTOGRAM_BINS).fill(0)
  const stride = Math.max(1, Math.ceil(Math.sqrt((width * height) / (1024 * 1024))))
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
      red[r]++
      green[g]++
      blue[b]++
      luminance[Math.min(255, (0.2126 * r + 0.7152 * g + 0.0722 * b) | 0)]++
    }
  }
  return { red, green, blue, luminance }
}

export type HistogramView = 'rgb' | 'luminance' | 'red' | 'green' | 'blue'

export function histogramPath(bins: number[], max: number, width: number, height: number): string {
  const smooth = bins.map((_value, i) => {
    // A compact triangular filter gives the histogram the smooth profile seen in photo editors.
    let total = 0, weight = 0
    for (let offset = -3; offset <= 3; offset++) {
      const w = 4 - Math.abs(offset)
      total += (bins[Math.max(0, Math.min(255, i + offset))] ?? 0) * w
      weight += w
    }
    return total / weight
  })
  const points = smooth.map((v, i) => `${(i / 255) * width},${height - (v / max) * (height - 5)}`)
  return `M 0,${height} L ${points.join(' L ')} L ${width},${height} Z`
}
