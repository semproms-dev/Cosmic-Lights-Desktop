import type { CurvePoint } from '../editor/curves'

/** The renderer needs two endpoints and strictly increasing 0–255 x values. */
export function validateCurvePoints(value: unknown): CurvePoint[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 256) {
    throw new Error('A curve must have between 2 and 256 points')
  }
  const points = value.map((point: unknown) => {
    if (typeof point !== 'object' || point === null || !('x' in point) || !('y' in point)) {
      throw new Error('Each curve point must have x and y coordinates')
    }
    const { x, y } = point
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)
      || x < 0 || x > 255 || y < 0 || y > 255) {
      throw new Error('Curve coordinates must be finite numbers between 0 and 255')
    }
    return { x, y }
  })
  if (points[0].x !== 0 || points[points.length - 1].x !== 255
    || points.some((point, index) => index > 0 && point.x <= points[index - 1].x)) {
    throw new Error('Curve x coordinates must increase strictly from 0 to 255')
  }
  return points
}
