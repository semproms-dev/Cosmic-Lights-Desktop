import type { EditSnapshot } from './sidecar'
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const fields = (value: unknown, keys: string[]) => isRecord(value) && keys.every((key) => finite(value[key]))
const numbers = (value: unknown) => isRecord(value) && Object.values(value).every(finite)
const point = (value: unknown) => fields(value, ['x', 'y'])
export function isEditSnapshot(value: unknown): value is EditSnapshot {
  if (!isRecord(value) || !isRecord(value.curves) || !isRecord(value.orientation)) return false
  const curves = value.curves, o = value.orientation
  return numbers(value.adjustments) && ['rgb', 'red', 'green', 'blue'].every((key) =>
    Array.isArray(curves[key]) && curves[key].length >= 2 && curves[key].every(point))
    && (value.cropRegion === null || fields(value.cropRegion, ['x', 'y', 'width', 'height']))
    && typeof value.cropRatio === 'string' && ['portrait', 'landscape'].includes(String(value.cropOrientation))
    && finite(o.quarterTurns) && [0, 1, 2, 3].includes(o.quarterTurns) && finite(o.angleDeg)
    && typeof o.flipH === 'boolean' && typeof o.flipV === 'boolean'
    && fields(value.geometry, ['distortion', 'perspectiveV', 'perspectiveH', 'scaleX', 'scaleY', 'offsetX', 'offsetY'])
    && Array.isArray(value.masks) && value.masks.every(isMask)
    && new Set(value.masks.map((mask) => mask.id)).size === value.masks.length
}
function isMask(mask: unknown): mask is EditSnapshot['masks'][number] {
  if (!isRecord(mask)) return false
  const p = mask.prompt
  return typeof mask.id === 'string' && typeof mask.name === 'string'
    && ['brush', 'subject', 'background', 'sky', 'linear', 'radial', 'object'].includes(String(mask.type))
    && typeof mask.invert === 'boolean' && finite(mask.version) && numbers(mask.adjustments)
    && (mask.refinementKey === undefined || typeof mask.refinementKey === 'string')
    && Array.isArray(mask.strokes) && mask.strokes.every((s) => isRecord(s) && finite(s.radius) && finite(s.hardness)
      && ['add', 'erase'].includes(String(s.mode)) && Array.isArray(s.points) && s.points.every(point))
    && (mask.gradient === null || fields(mask.gradient, ['x1', 'y1', 'x2', 'y2']))
    && (mask.radial === null || fields(mask.radial, ['cx', 'cy', 'rx', 'ry', 'rotation', 'feather']))
    && (p === null || (isRecord(p) && Array.isArray(p.points)
      && p.points.every((v) => isRecord(v) && point(v) && (v.label === 0 || v.label === 1))
      && (p.box === null || fields(p.box, ['x0', 'y0', 'x1', 'y1']))
      && (p.granularity === undefined || ['auto', 'whole', 'part', 'detail'].includes(String(p.granularity)))))
}
