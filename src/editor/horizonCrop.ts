import { applyMat3, IDENTITY_GEOMETRY, type Geometry } from './geometry'
import type { CropRegion } from './image'
import { uvTransform, type Orientation } from './rotation'

/**
 * Shrink the existing source-space crop about its centre until its displayed
 * rectangle samples only image pixels. Uses the same transform as preview and
 * export, including quarter turns, mirrors, perspective and lens correction.
 * The crop keeps its aspect; it never grows beyond the previous selection.
 */
export function horizonCrop(
  crop: CropRegion | null,
  width: number,
  height: number,
  orientation: Orientation,
  geometry: Geometry = IDENTITY_GEOMETRY,
): CropRegion {
  const base = crop ?? { x: 0, y: 0, width, height }
  let cx = base.x + base.width / 2
  let cy = base.y + base.height / 2
  const region = (scale: number): CropRegion => ({
    x: cx - base.width * scale / 2,
    y: cy - base.height * scale / 2,
    width: base.width * scale,
    height: base.height * scale,
  })
  const fits = (scale: number): boolean => {
    const transform = uvTransform(orientation, region(scale), width, height, geometry)
    const [a, b, c, d] = transform.matrix
    // A homography with positive denominator maps the frame to a convex quad.
    // Bound that quad before the radial lens step. Bounding the radial factor
    // over the entire box also covers curved edges, not just its four corners.
    const points = [0, 1].flatMap(x => [0, 1].map(y => {
      const p = applyMat3(transform.geometryMatrix, { x: x - .5, y: y - .5 })
      return { x: transform.center[0] + a * p.x + c * p.y - .5,
        y: transform.center[1] + b * p.x + d * p.y - .5 }
    }))
    const xs = points.map(p => p.x), ys = points.map(p => p.y)
    const xmin = Math.min(...xs), xmax = Math.max(...xs)
    const ymin = Math.min(...ys), ymax = Math.max(...ys)
    const maxRadius = (Math.max(Math.abs(xmin), Math.abs(xmax)) * transform.lens.scale[0]) ** 2
      + (Math.max(Math.abs(ymin), Math.abs(ymax)) * transform.lens.scale[1]) ** 2
    const factor = 1 + transform.lens.k1 * maxRadius
    const bounds = (lo: number, hi: number) => [lo, hi, lo * factor, hi * factor]
    const xb = bounds(xmin, xmax), yb = bounds(ymin, ymax)
    // Half a source pixel keeps filtering away from the image boundary.
    return Math.min(...xb) >= -.5 + .5 / width && Math.max(...xb) <= .5 - .5 / width
      && Math.min(...yb) >= -.5 + .5 / height && Math.max(...yb) <= .5 - .5 / height
  }
  // Lens correction can put an off-centre crop's centre outside the source.
  // In that exceptional case use the image centre, where lens correction is fixed.
  if (!fits(0)) {
    cx = width / 2
    cy = height / 2
  }
  if (fits(1)) return region(1)
  let low = 0, high = 1
  for (let i = 0; i < 48; i++) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  return region(low)
}
