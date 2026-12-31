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

test('empty commits do nothing and a fork has its own redo path', () => {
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

test('editing behind the tip preserves the old variant and restores its redo path', () => {
  let current = initHistory(state())
  const originalBranch = current.activeBranchId
  current = reduce(current, { type: 'SET', key: 'exposure', value: 10 })
  current = reduce(current, { type: 'COMMIT' })
  const commonId = current.entries[1].id
  current = reduce(current, { type: 'SET', key: 'exposure', value: 20 })
  current = reduce(current, { type: 'COMMIT' })
  const oldTip = current.entries[2]
  current = reduce(current, { type: 'UNDO' })
  current = reduce(current, { type: 'SET', key: 'exposure', value: 30 })
  current = reduce(current, { type: 'COMMIT' })
  const newBranch = current.activeBranchId
  expect(current.branches).toHaveLength(2)
  expect(newBranch).not.toBe(originalBranch)
  expect(current.entries[1].id).toBe(commonId)
  expect(current.branches[0].entries[2]).toBe(oldTip)
  current = reduce(current, { type: 'SWITCH_HISTORY_BRANCH', id: originalBranch })
  expect(current.present.adjustments.exposure).toBe(10)
  expect(current.future).toHaveLength(1)
  current = reduce(current, { type: 'REDO' })
  expect(current.present.adjustments.exposure).toBe(20)
  current = reduce(current, { type: 'SWITCH_HISTORY_BRANCH', id: newBranch })
  expect(current.present.adjustments.exposure).toBe(30)
  expect(current.future).toHaveLength(0)
})

test('empty commits and navigation do not create branches; deletes affect only the selected variant', () => {
  let current = initHistory(state())
  const originalBranch = current.activeBranchId
  current = reduce(current, { type: 'ROTATE_CW' })
  current = reduce(current, { type: 'COMMIT' })
  const sharedId = current.entries[1].id
  current = reduce(current, { type: 'FLIP_H' })
  current = reduce(current, { type: 'COMMIT' })
  current = reduce(current, { type: 'JUMP_TO_HISTORY', id: sharedId })
  expect(reduce(current, { type: 'COMMIT' })).toBe(current)
  expect(reduce(current, { type: 'SWITCH_HISTORY_BRANCH', id: 'missing' })).toBe(current)
  expect(current.branches).toHaveLength(1)
  current = reduce(current, { type: 'FLIP_V' })
  current = reduce(current, { type: 'COMMIT' })
  current = reduce(current, { type: 'DELETE_HISTORY_ENTRY', id: sharedId })
  expect(current.entries).toHaveLength(2)
  current = reduce(current, { type: 'SWITCH_HISTORY_BRANCH', id: originalBranch })
  expect(current.entries).toHaveLength(3)
  expect(current.entries[1].id).toBe(sharedId)
  expect(current.present.orientation.quarterTurns).toBe(1)
  expect(current.present.orientation.flipV).toBe(false)
})

test('clearing the image resets all variants', () => {
  let current = initHistory(state())
  current = reduce(current, { type: 'ROTATE_CW' })
  current = reduce(current, { type: 'COMMIT' })
  current = reduce(current, { type: 'UNDO' })
  current = reduce(current, { type: 'FLIP_H' })
  current = reduce(current, { type: 'COMMIT' })
  expect(current.branches).toHaveLength(2)
  current = reduce(current, { type: 'CLEAR_IMAGE' })
  expect(current.branches).toHaveLength(1)
  expect(current.entries).toHaveLength(1)
  expect(current.past).toHaveLength(0)
  expect(current.future).toHaveLength(0)
})
