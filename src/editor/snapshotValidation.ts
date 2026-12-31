import type { EditSnapshot } from './sidecar'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const numbers = (value: unknown): boolean => isRecord(value) && Object.values(value).every(finite)
const fields = (value: unknown, keys: string[]): boolean =>
  isRecord(value) && keys.every((key) => finite(value[key]))
const point = (value: unknown): boolean => fields(value, ['x', 'y'])

/** Validate every nested field consumed by history diffs and the renderer. */
export function isEditSnapshot(value: unknown): value is EditSnapshot {
  if (!isRecord(value) || !isRecord(value.curves) || !isRecord(value.orientation)) return false
  const curves = value.curves
  const orientation = value.orientation
  return numbers(value.adjustments)
    && ['rgb', 'red', 'green', 'blue'].every((key) =>
      Array.isArray(curves[key]) && curves[key].length >= 2 && curves[key].every(point))
    && (value.cropRegion === null || fields(value.cropRegion, ['x', 'y', 'width', 'height']))
    && typeof value.cropRatio === 'string'
    && ['portrait', 'landscape'].includes(String(value.cropOrientation))
    && [0, 1, 2, 3].includes(Number(orientation.quarterTurns))
    && finite(orientation.quarterTurns) && finite(orientation.angleDeg)
    && typeof orientation.flipH === 'boolean' && typeof orientation.flipV === 'boolean'
    && fields(value.geometry, ['distortion', 'perspectiveV', 'perspectiveH', 'scaleX', 'scaleY', 'offsetX', 'offsetY'])
    && Array.isArray(value.masks) && value.masks.every(isMask)
    && new Set(value.masks.map((mask) => mask.id)).size === value.masks.length
}

function isMask(mask: unknown): mask is EditSnapshot['masks'][number] {
  if (!isRecord(mask)) return false
  const prompt = mask.prompt
  return typeof mask.id === 'string' && typeof mask.name === 'string'
    && ['brush', 'subject', 'background', 'sky', 'linear', 'radial', 'object'].includes(String(mask.type))
    && typeof mask.invert === 'boolean' && finite(mask.version) && numbers(mask.adjustments)
    && (mask.refinementKey === undefined || typeof mask.refinementKey === 'string')
    && Array.isArray(mask.strokes) && mask.strokes.every((stroke) =>
      isRecord(stroke) && finite(stroke.radius) && finite(stroke.hardness)
      && ['add', 'erase'].includes(String(stroke.mode))
      && Array.isArray(stroke.points) && stroke.points.every(point))
    && (mask.gradient === null || fields(mask.gradient, ['x1', 'y1', 'x2', 'y2']))
    && (mask.radial === null || fields(mask.radial, ['cx', 'cy', 'rx', 'ry', 'rotation', 'feather']))
    && (prompt === null || (isRecord(prompt) && Array.isArray(prompt.points)
      && prompt.points.every((p) => isRecord(p) && point(p) && (p.label === 0 || p.label === 1))
      && (prompt.box === null || fields(prompt.box, ['x0', 'y0', 'x1', 'y1']))
      && (prompt.granularity === undefined || ['auto', 'whole', 'part', 'detail'].includes(String(prompt.granularity)))))
}
