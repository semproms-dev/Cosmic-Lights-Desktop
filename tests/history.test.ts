import { expect, test } from 'vitest'
import { initHistory, undoable } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { state } from './state'
const reduce = undoable(editorReducer)

test('drag updates become one checkpoint, undo and redo restore the edit', () => {
  const initial = initHistory(state())
  let current = initial
  for (const value of [10, 20, 30]) current = reduce(current, { type: 'SET', key: 'exposure', value })
  expect(current.past).toHaveLength(0)
  current = reduce(current, { type: 'COMMIT' })
  expect(current.past).toHaveLength(1)
  const undone = reduce(current, { type: 'UNDO' })
  expect(undone.present.adjustments).toEqual(initial.present.adjustments)
  expect(reduce(undone, { type: 'REDO' }).present.adjustments.exposure).toBe(30)
})

test('colour and noise sliders travel through the same undo path', () => {
  const initial = initHistory(state())
  let current = initial
  for (const value of [10, 20, 35]) {
    current = reduce(current, { type: 'SET', key: 'temperature', value })
    current = reduce(current, { type: 'SET', key: 'colorNoise', value })
  }
  expect(current.past).toHaveLength(0)

  current = reduce(current, { type: 'COMMIT' })
  expect(current.present.adjustments.temperature).toBe(35)
  expect(current.present.adjustments.colorNoise).toBe(35)
  expect(current.past).toHaveLength(1)

  const undone = reduce(current, { type: 'UNDO' })
  expect(undone.present.adjustments).toEqual(initial.present.adjustments)
  expect(reduce(undone, { type: 'REDO' }).present.adjustments.colorNoise).toBe(35)
})

test('empty commits do nothing and a new branch has its own redo path', () => {
  let current = initHistory(state())
  expect(reduce(current, { type: 'COMMIT' })).toBe(current)
  current = reduce(current, { type: 'ROTATE_CW' })
  current = reduce(current, { type: 'COMMIT' })
  current = reduce(current, { type: 'UNDO' })
  current = reduce(current, { type: 'FLIP_H' })
  current = reduce(current, { type: 'COMMIT' })
  expect(current.future).toHaveLength(0)
  expect(current.entries).toHaveLength(2)
  expect(reduce(current, { type: 'REDO' })).toBe(current)
})

test('applying multiple curve channels is one undo step and unchanged curves add no history', () => {
  const initial = initHistory(state())
  let current = initial
  for (const channel of ['rgb', 'red', 'green', 'blue'] as const) {
    current = reduce(current, { type: 'SET_CURVE', channel, points: [{ x: 0, y: 0 }, { x: 128, y: 180 }, { x: 255, y: 255 }] })
  }
  current = reduce(current, { type: 'COMMIT' })
  expect(current.past).toHaveLength(1)
  expect(reduce(current, { type: 'UNDO' }).present.curves).toEqual(initial.present.curves)
  expect(reduce(current, { type: 'COMMIT' })).toBe(current)
})
