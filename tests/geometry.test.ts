import { getImageDisplayRect, imagePointToPointer, pointerToImagePoint, IDENTITY_VIEW } from '../src/editor/crop'
import { expect, test } from 'vitest'
import { distort, undistort } from '../src/editor/geometry'
import { applyUvTransform, uvTransform, turn, IDENTITY_ORIENTATION } from '../src/editor/rotation'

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

test('rotated overlay coordinates match the renderer letterbox', () => {
  const width = 1600, height = 900, containerWidth = 1000, containerHeight = 700
  for (const angleDeg of [-45, -25, 0, 30, 45]) {
    for (const quarterTurns of [0, 1, 2, 3] as const) {
      const orientation = { ...IDENTITY_ORIENTATION, angleDeg, quarterTurns }
      const transform = uvTransform(orientation, null, width, height)
      const display = getImageDisplayRect(transform.displayedAspect, 1, containerWidth, containerHeight)
      for (const uv of [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: .3, y: .7 }]) {
        const source = applyUvTransform(transform, uv)
        const expected = { x: display.x + uv.x * display.width, y: display.y + uv.y * display.height }
        const pointer = imagePointToPointer({ x: source.x * width, y: source.y * height },
          containerWidth, containerHeight, width, height, null, IDENTITY_VIEW, orientation)
        expect(pointer.x).toBeCloseTo(expected.x, 8)
        expect(pointer.y).toBeCloseTo(expected.y, 8)
        const restored = pointerToImagePoint(expected, containerWidth, containerHeight,
          width, height, null, IDENTITY_VIEW, orientation)
        expect(restored.x).toBeCloseTo(source.x * width, 8)
        expect(restored.y).toBeCloseTo(source.y * height, 8)
      }
    }
  }
})
