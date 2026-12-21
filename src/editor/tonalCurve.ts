import { NEUTRAL_ZONES, zoneOutput, type TonalZones } from './tonalZones'
import type { CurvePoint } from './curves'
import { interpolateMonotone } from './curvesMath'

export interface TonalLevels { shadows: number; midtones: number; highlights: number }
export const NEUTRAL_LEVELS: TonalLevels = { shadows: 0, midtones: 0.5, highlights: 1 }

// Metadata follows the applied point arrays across modal mounts and undo/redo.
// Weak keys release entries when the editor/history releases the curves.
const tonalSources = new WeakMap<CurvePoint[], { points: CurvePoint[]; levels: TonalLevels; zones: TonalZones }>()
export function tonalCurveSource(points: CurvePoint[]): { points: CurvePoint[]; levels: TonalLevels; zones: TonalZones } {
  return tonalSources.get(points) ?? { points, levels: NEUTRAL_LEVELS, zones: NEUTRAL_ZONES }
}

/** Input black/white clipping and a midpoint mapped to half output intensity. */
export function tonalCurve(points: CurvePoint[], levels: TonalLevels, zones: TonalZones = NEUTRAL_ZONES): CurvePoint[] {
  const { shadows, midtones, highlights } = levels
  if (shadows === 0 && midtones === 0.5 && highlights === 1 && Object.values(zones).every(value => value === 0)) return points
  const evaluate = interpolateMonotone(points)
  const midpoint = (midtones - shadows) / (highlights - shadows)
  const gamma = Math.log(0.5) / Math.log(midpoint)
  const positions = new Set([0, shadows, midtones, highlights, 1])
  for (let i = 1; i < 64; i++) positions.add(i / 64)
  for (const point of points) positions.add(controlToInputX(point.x, levels) / 255)
  const result = [...positions].sort((a, b) => a - b).map(x => {
    const normalized = Math.max(0, Math.min(1, (x - shadows) / (highlights - shadows)))
    return { x: x * 255, y: zoneOutput(evaluate(normalized ** gamma * 255), zones) }
  })
  tonalSources.set(result, { points, levels: { ...levels }, zones: { ...zones } })
  return result
}

/** Map a visible input coordinate into the underlying control curve. */
export function inputToControlX(x: number, levels: TonalLevels): number {
  const span = levels.highlights - levels.shadows
  const gamma = Math.log(0.5) / Math.log((levels.midtones - levels.shadows) / span)
  return Math.max(0, Math.min(1, (x / 255 - levels.shadows) / span)) ** gamma * 255
}

/** Position a real control point on the tonally transformed graph. */
export function controlToInputX(x: number, levels: TonalLevels): number {
  const span = levels.highlights - levels.shadows
  const gamma = Math.log(0.5) / Math.log((levels.midtones - levels.shadows) / span)
  return (levels.shadows + span * (x / 255) ** (1 / gamma)) * 255
}
