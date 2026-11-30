/**
 * Sky selection from pixels alone, with no extra model to bundle or download.
 *
 * A dedicated semantic model would be ideal, but the app already ships three
 * ONNX graphs and its WebKitGTK build is close to the WASM heap limit. Sky is a
 * unusually well-behaved region instead: it touches the top edge, changes
 * colour slowly, and stops at a visible horizon. Growing a region from several
 * seeds along the top band, where each step is charged only for *abrupt* colour
 * changes, exploits exactly those properties without an inference pass.
 *
 * The result is a soft weight map at the worker's reduced resolution; WebGL
 * stretches it to the image with LINEAR filtering, as it does for every other
 * generated alpha.
 */

/** Longest side of the image fed to the region grower. Sky is low-frequency. */
export const SKY_INPUT_MAX = 768

// A step is only charged once it is larger than the drift a clear sky naturally
// has across one pixel. Charging every tiny gradient would exhaust the budget
// long before the horizon, even in a perfectly uniform blue frame.
const STEP_TOLERANCE = 0.022
const STEP_GAIN = 11
// Edges (branches, ridges, buildings) are where the horizon is. A small
// additional charge makes the grower prefer smooth sky over crossing them.
const EDGE_TOLERANCE = 0.035
const EDGE_GAIN = 5
// A hard colour gate stops the region from continuing into ground that happens
// to be smooth too (a pale wall under a pale sky), without penalising clouds:
// they are far from the reference *as a whole* but reached gradually. The limit
// widens towards the bottom because a real sky can shift a lot in hue between
// its zenith and the horizon (blue to orange at sunset).
const REFERENCE_MAX_TOP = 0.5
const REFERENCE_MAX_BOTTOM = 1.05
// Mild bias towards growing up rather than down. The sea can be as blue as the
// sky; the horizon edge does most of the work, this just breaks ties.
const DOWNWARD_COST = 0.00035
const MAX_COST = 1
const FULL_WEIGHT_COST = 0.2
const ZERO_WEIGHT_COST = 0.95

/**
 * Binary min-heap of `(cost, pixel)` entries. A pixel may be pushed more than
 * once when a cheaper path to it is found; stale entries are skipped on pop.
 */
class MinHeap {
  private readonly costs: number[] = []
  private readonly indices: number[] = []

  get size(): number {
    return this.costs.length
  }

  push(cost: number, index: number): void {
    let position = this.costs.length
    this.costs.push(cost)
    this.indices.push(index)
    while (position > 0) {
      const parent = (position - 1) >> 1
      if (this.costs[parent] <= cost) break
      this.costs[position] = this.costs[parent]
      this.indices[position] = this.indices[parent]
      position = parent
    }
    this.costs[position] = cost
    this.indices[position] = index
  }

  pop(): { cost: number; index: number } | null {
    if (this.costs.length === 0) return null
    const cost = this.costs[0]
    const index = this.indices[0]
    const lastCost = this.costs.pop() as number
    const lastIndex = this.indices.pop() as number
    if (this.costs.length > 0) {
      let position = 0
      for (;;) {
        let child = position * 2 + 1
        if (child >= this.costs.length) break
        if (child + 1 < this.costs.length && this.costs[child + 1] < this.costs[child]) child++
        if (this.costs[child] >= lastCost) break
        this.costs[position] = this.costs[child]
        this.indices[position] = this.indices[child]
        position = child
      }
      this.costs[position] = lastCost
      this.indices[position] = lastIndex
    }
    return { cost, index }
  }
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  values.sort((a, b) => a - b)
  const middle = values.length >> 1
  return values.length % 2 === 0 ? (values[middle - 1] + values[middle]) / 2 : values[middle]
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const x = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)))
  return x * x * (3 - 2 * x)
}

/**
 * Converts top-down RGBA bytes into a 0..255 sky weight map of the same size.
 *
 * @param rgba - `ImageData.data` from the worker's OffscreenCanvas.
 * @param width - Width of the RGBA buffer, in pixels.
 * @param height - Height of the RGBA buffer, in pixels.
 * @returns One byte per pixel: 255 for certain sky, 0 for certain non-sky.
 */
export function skyAlphaFromRgba(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const pixels = width * height
  if (rgba.length < pixels * 4) {
    throw new Error(`Sky segmentation expected ${pixels * 4} RGBA bytes, received ${rgba.length}`)
  }

  // Opponent colours rather than raw RGB: a luminance change (a cloud) and a
  // hue change (blue to orange at sunset) can be weighted separately.
  const light = new Float32Array(pixels)
  const blueYellow = new Float32Array(pixels)
  const redGreen = new Float32Array(pixels)
  const edge = new Float32Array(pixels)

  for (let pixel = 0; pixel < pixels; pixel++) {
    const offset = pixel * 4
    const r = rgba[offset] / 255
    const g = rgba[offset + 1] / 255
    const b = rgba[offset + 2] / 255
    light[pixel] = (r + g + b) / 3
    blueYellow[pixel] = b - (r + g) / 2
    redGreen[pixel] = r - g
  }

  const distance = (a: number, b: number): number =>
    Math.abs(light[a] - light[b]) +
    0.6 * Math.abs(blueYellow[a] - blueYellow[b]) +
    0.6 * Math.abs(redGreen[a] - redGreen[b])

  // Look right and down only: every pixel is compared with the same neighbour
  // it can be reached from, and borders simply reuse themselves.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x
      const right = x + 1 < width ? pixel + 1 : pixel
      const down = y + 1 < height ? pixel + width : pixel
      edge[pixel] = Math.max(distance(pixel, right), distance(pixel, down))
    }
  }

  // One seed per horizontal bin of the top band. Several seeds matter: a tree
  // poking into the frame must not decide the whole selection.
  const bandRows = Math.max(2, Math.round(height * 0.1))
  const bins = Math.min(32, width)
  const bestScore = new Float32Array(bins).fill(-1)
  const bestPixel = new Int32Array(bins).fill(-1)
  for (let y = 0; y < bandRows; y++) {
    for (let x = 0; x < width; x++) {
      const bin = Math.min(bins - 1, Math.floor((x * bins) / width))
      const pixel = y * width + x
      const smooth = 1 - Math.min(1, edge[pixel] / 0.05)
      const blue = Math.min(1, Math.max(0, (blueYellow[pixel] + 0.02) * 3))
      const bright = Math.min(1, Math.max(0, (light[pixel] - 0.3) * 2.2))
      const neutral = 1 - Math.min(1, (Math.abs(blueYellow[pixel]) + Math.abs(redGreen[pixel])) / 0.2)
      const score = 0.45 * smooth + 0.3 * blue + 0.3 * bright + 0.15 * neutral + 0.1 * (1 - y / bandRows)
      if (score > bestScore[bin]) {
        bestScore[bin] = score
        bestPixel[bin] = pixel
      }
    }
  }

  const seeds: number[] = []
  for (let bin = 0; bin < bins; bin++) {
    if (bestScore[bin] >= 0.3 && bestPixel[bin] >= 0) seeds.push(bestPixel[bin])
  }
  // A night sky, a heavily cropped frame or an all-green top band can leave no
  // plausible seed. Falling back to the top row keeps the tool useful instead
  // of silently returning an empty mask.
  if (seeds.length < 3) {
    seeds.length = 0
    for (let bin = 0; bin < bins; bin++) {
      const x = Math.min(width - 1, Math.floor(((bin + 0.5) * width) / bins))
      seeds.push(x)
    }
  }

  const referenceLight = median(seeds.map((pixel) => light[pixel]))
  const referenceBlue = median(seeds.map((pixel) => blueYellow[pixel]))
  const referenceRed = median(seeds.map((pixel) => redGreen[pixel]))
  const distanceToReference = (pixel: number): number =>
    Math.abs(light[pixel] - referenceLight) +
    0.6 * Math.abs(blueYellow[pixel] - referenceBlue) +
    0.6 * Math.abs(redGreen[pixel] - referenceRed)

  // Float64 matters here: a Float32 round-trip can make a popped entry look
  // marginally more expensive than the value stored for its pixel, which would
  // discard it as stale and stop the grower after the first row.
  const cost = new Float64Array(pixels).fill(Number.POSITIVE_INFINITY)
  const heap = new MinHeap()
  for (const seed of seeds) {
    cost[seed] = 0
    heap.push(0, seed)
  }

  while (heap.size > 0) {
    const entry = heap.pop() as { cost: number; index: number }
    if (entry.cost > cost[entry.index]) continue // Superseded by a cheaper path.
    const x = entry.index % width
    const y = (entry.index - x) / width
    for (let offset = -1; offset <= 1; offset += 2) {
      const nx = x + offset
      if (nx < 0 || nx >= width) continue
      const neighbour = entry.index + offset
      const ny = y
      visit(neighbour, ny)
    }
    if (y + 1 < height) visit(entry.index + width, y + 1)
    if (y - 1 >= 0) visit(entry.index - width, y - 1)

    function visit(neighbour: number, ny: number): void {
      const referenceLimit = REFERENCE_MAX_TOP + (REFERENCE_MAX_BOTTOM - REFERENCE_MAX_TOP) * (ny / height)
      if (distanceToReference(neighbour) > referenceLimit) return
      const step = Math.max(0, distance(entry.index, neighbour) - STEP_TOLERANCE) * STEP_GAIN
      const edgeCost = Math.max(0, edge[neighbour] - EDGE_TOLERANCE) * EDGE_GAIN
      const downward = ny > y ? DOWNWARD_COST * (1 + ny / height) : 0
      const next = entry.cost + step + edgeCost + downward
      if (next >= MAX_COST || next >= cost[neighbour]) return
      cost[neighbour] = next
      heap.push(next, neighbour)
    }
  }

  const alpha = new Uint8Array(pixels)
  for (let pixel = 0; pixel < pixels; pixel++) {
    const weight = cost[pixel] === Number.POSITIVE_INFINITY
      ? 0
      : 1 - smoothstep(FULL_WEIGHT_COST, ZERO_WEIGHT_COST, cost[pixel])
    alpha[pixel] = Math.round(weight * 255)
  }

  // A few bright details inside the sky can exceed the step budget locally.
  // Fill those pinholes before feathering, but only when most neighbours agree.
  for (let pass = 0; pass < 2; pass++) {
    const filled = alpha.slice()
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const pixel = y * width + x
        if (alpha[pixel] >= 64) continue
        const neighbours = [pixel - 1, pixel + 1, pixel - width, pixel + width]
        let count = 0
        let sum = 0
        for (const neighbour of neighbours) {
          if (alpha[neighbour] >= 160) {
            count++
            sum += alpha[neighbour]
          }
        }
        if (count >= 3) filled[pixel] = Math.round(sum / count)
      }
    }
    alpha.set(filled)
  }

  const feathered = new Uint8Array(pixels)
  const kernel = [1, 2, 1, 2, 4, 2, 1, 2, 1]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0
      let weight = 0
      for (let ky = -1; ky <= 1; ky++) {
        const sy = Math.min(height - 1, Math.max(0, y + ky))
        for (let kx = -1; kx <= 1; kx++) {
          const sx = Math.min(width - 1, Math.max(0, x + kx))
          const k = kernel[(ky + 1) * 3 + kx + 1]
          sum += alpha[sy * width + sx] * k
          weight += k
        }
      }
      feathered[y * width + x] = Math.round(sum / weight)
    }
  }
  return feathered
}
