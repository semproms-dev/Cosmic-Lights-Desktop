import { expect, test } from 'vitest'
import { NEUTRAL_ZONES, ZONE_KEYS, zoneOutput, zoneInput } from '../src/editor/tonalZones'
import { tonalCurve, tonalCurveSource, NEUTRAL_LEVELS } from '../src/editor/tonalCurve'
import { IDENTITY_CURVE } from '../src/editor/curves'

test('each zone changes the curve and preserves its parameters for reopening', () => {
  expect(tonalCurve(IDENTITY_CURVE, NEUTRAL_LEVELS, NEUTRAL_ZONES)).toBe(IDENTITY_CURVE)
  for (const key of ZONE_KEYS) for (const amount of [-100, 100]) {
    const zones = { ...NEUTRAL_ZONES, [key]: amount }
    const points = tonalCurve(IDENTITY_CURVE, NEUTRAL_LEVELS, zones)
    expect(points.some(p => Math.abs(p.x - p.y) > 1)).toBe(true)
    expect(tonalCurveSource(points).zones).toEqual(zones)
    expect(tonalCurveSource(points).points).toBe(IDENTITY_CURVE)
  }
})

test('extreme zone values retain monotonic bounded output and invertible control coordinates', () => {
  for (const sign of [-1, 1]) {
    const zones = { ...NEUTRAL_ZONES }
    ZONE_KEYS.forEach((key, index) => { zones[key] = (index % 2 ? -100 : 100) * sign })
    let previous = -1
    for (let x = 0; x <= 255; x++) {
      const output = zoneOutput(x, zones)
      expect(output).toBeGreaterThanOrEqual(previous - 1e-10)
      expect(output).toBeGreaterThanOrEqual(0)
      expect(output).toBeLessThanOrEqual(255)
      expect(zoneInput(output, zones)).toBeCloseTo(x, 5)
      previous = output
    }
  }
})
