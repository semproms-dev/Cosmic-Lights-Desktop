import { interpolateMonotone } from './curvesMath'

export const ZONE_KEYS = ['whites', 'highlights', 'lights', 'darks', 'shadows', 'blacks'] as const
export type TonalZones = Record<(typeof ZONE_KEYS)[number], number>
export const NEUTRAL_ZONES: TonalZones = { whites: 0, highlights: 0, lights: 0, darks: 0, shadows: 0, blacks: 0 }
const anchors = [['blacks', 0], ['blacks', 0.05], ['shadows', 0.15], ['darks', 0.35], ['lights', 0.65], ['highlights', 0.85], ['whites', 0.95], ['whites', 1]] as const

/** Bounded anchors retain ordering even with opposite extreme adjustments. */
export function zoneOutput(value: number, zones: TonalZones): number {
  const points = anchors.map(([key, x]) => ({ x: x * 255, y: Math.max(0, Math.min(1, x + Math.max(-100, Math.min(100, zones[key])) * (key === 'blacks' || key === 'whites' ? 0.0002 : 0.0006))) * 255 }))
  return interpolateMonotone(points)(value)
}

export function zoneInput(value: number, zones: TonalZones): number {
  if (value <= zoneOutput(0, zones)) return 0
  if (value >= zoneOutput(255, zones)) return 255
  let low = 0, high = 255
  for (let i = 0; i < 32; i++) {
    const middle = (low + high) / 2
    if (zoneOutput(middle, zones) < value) low = middle
    else high = middle
  }
  return (low + high) / 2
}
