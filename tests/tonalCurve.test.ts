import { expect, test } from 'vitest'
import { IDENTITY_CURVE } from '../src/editor/curves'
import { NEUTRAL_LEVELS, tonalCurve } from '../src/editor/tonalCurve'

test('neutral markers preserve the existing curve', () => {
  expect(tonalCurve(IDENTITY_CURVE, NEUTRAL_LEVELS)).toBe(IDENTITY_CURVE)
})
test('black, midpoint and white markers drive the displayed curve', () => {
  const points = tonalCurve(IDENTITY_CURVE, { shadows: 0.1, midtones: 0.6, highlights: 0.9 })
  expect(points.find(p => p.x === 0.1 * 255)?.y).toBe(0)
  expect(points.find(p => p.x === 0.6 * 255)?.y).toBeCloseTo(127.5)
  expect(points.find(p => p.x === 0.9 * 255)?.y).toBe(255)
  expect(points.every((p, i) => i === 0 || p.y >= points[i - 1].y)).toBe(true)
})
