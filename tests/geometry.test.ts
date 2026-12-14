import { expect, test } from 'vitest'
import { distort, undistort } from '../src/editor/geometry'
import { turn, IDENTITY_ORIENTATION } from '../src/editor/rotation'

test.each([[false, false], [true, false], [false, true], [true, true]])('four turns restore orientation with flips %s/%s', (flipH, flipV) => {
  const initial = { ...IDENTITY_ORIENTATION, flipH, flipV }
  let current = initial
  for (let i = 0; i < 4; i++) current = turn(current, 'cw')
  expect(current).toEqual(initial)
  expect(turn(turn(initial, 'cw'), 'ccw')).toEqual(initial)
})

test.each([-0.3, 0, 0.3])('lens distortion is reversible at coefficient %s', k => {
  for (const point of [{ x: 0.5, y: 0.5 }, { x: 0, y: 0 }, { x: 0.8, y: 0.2 }]) {
    const scale: [number, number] = [1.6, 1.2]
    const restored = undistort(distort(point, k, scale), k, scale)
    expect(restored.x).toBeCloseTo(point.x, 8)
    expect(restored.y).toBeCloseTo(point.y, 8)
  }
})
