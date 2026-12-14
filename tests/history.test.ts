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

test('empty commits do nothing and a new edit discards redo', () => {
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
