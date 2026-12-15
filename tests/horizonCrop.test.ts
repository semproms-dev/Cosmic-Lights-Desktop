import { expect, test } from 'vitest'
import { horizonCrop } from '../src/editor/horizonCrop'
import { applyUvTransform, IDENTITY_ORIENTATION, uvTransform } from '../src/editor/rotation'
import { IDENTITY_GEOMETRY } from '../src/editor/geometry'
import { initHistory, undoable } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { state } from './state'

test('aligned output contains no empty pixels, including curved lens edges', () => {
  for (const [width, height] of [[1600, 900], [900, 1600], [1000, 1000]]) {
    for (const angleDeg of [-45, -12, 0, 20, 89]) {
      for (const quarterTurns of [0, 1, 2, 3] as const) {
        for (const distortion of [-100, 0, 100]) {
          const orientation = { ...IDENTITY_ORIENTATION, angleDeg, quarterTurns, flipH: true }
          const geometry = { ...IDENTITY_GEOMETRY, distortion, perspectiveH: 35, offsetY: 15 }
          const crop = horizonCrop(null, width, height, orientation, geometry)
          expect(crop.width).toBeGreaterThan(0)
          const transform = uvTransform(orientation, crop, width, height, geometry)
          for (let x = 0; x <= 20; x++) for (let y = 0; y <= 20; y++) {
            const uv = applyUvTransform(transform, { x: x / 20, y: y / 20 })
            expect(uv.x).toBeGreaterThanOrEqual(0)
            expect(uv.x).toBeLessThanOrEqual(1)
            expect(uv.y).toBeGreaterThanOrEqual(0)
            expect(uv.y).toBeLessThanOrEqual(1)
          }
        }
      }
    }
  }
})

test('keeps the existing crop centre and proportions without growing it', () => {
  const base = { x: 200, y: 120, width: 900, height: 600 }
  const crop = horizonCrop(base, 1600, 900, { ...IDENTITY_ORIENTATION, angleDeg: 18 })
  expect(crop.x + crop.width / 2).toBeCloseTo(650)
  expect(crop.y + crop.height / 2).toBeCloseTo(420)
  expect(crop.width / crop.height).toBeCloseTo(1.5)
  expect(crop.width).toBeLessThanOrEqual(base.width)
})

test('rotation and automatic crop undo together', () => {
  const reduce = undoable(editorReducer)
  const initial = initHistory(state())
  let current = reduce(initial, { type: 'SET_ROTATION_ANGLE', angleDeg: -10 })
  current = reduce(current, { type: 'SET_CROP', cropRegion: horizonCrop(null, 1600, 900, { ...IDENTITY_ORIENTATION, angleDeg: -10 }) })
  current = reduce(current, { type: 'COMMIT' })
  expect(current.past).toHaveLength(1)
  const undone = reduce(current, { type: 'UNDO' })
  expect(undone.present.orientation).toEqual(initial.present.orientation)
  expect(undone.present.cropRegion).toEqual(initial.present.cropRegion)
})
