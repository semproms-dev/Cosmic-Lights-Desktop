import { expect, test } from 'vitest'
import { activeHistoryEntry, initHistory, undoable, type HistoryState } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { planHistoryMerge, type MergeResolutions } from '../src/editor/historyMerge'
import { archiveHistory, restoreHistory } from '../src/editor/historyPersistence'
import { createMask } from '../src/editor/masks'
import { state } from './state'
const reduce = undoable(editorReducer)
const set = (s: HistoryState, key: string, value: number) => reduce(reduce(s, { type: 'SET', key, value }), { type: 'COMMIT' })
function fork() {
  let s = initHistory(state())
  s = set(s, 'exposure', 10)
  const sourceId = s.activeBranchId
  s = reduce(s, { type: 'UNDO' })
  s = set(s, 'contrast', 20)
  return { s, sourceId }
}
function merge(s: HistoryState, sourceId: string, resolutions: MergeResolutions = {}) {
  const plan = planHistoryMerge(s, sourceId)!
  return reduce(s, { type: 'MERGE_HISTORY_BRANCH', sourceBranchId: sourceId,
    targetEntryId: plan.targetEntryId, sourceEntryId: plan.sourceEntryId, resolutions })
}

test('combines independent edits into one undoable merge and preserves the source', () => {
  const { s, sourceId } = fork()
  const plan = planHistoryMerge(s, sourceId)!
  expect(plan.conflicts).toHaveLength(0)
  const merged = merge(s, sourceId)
  expect(merged.present.adjustments).toMatchObject({ exposure: 10, contrast: 20 })
  expect(merged.branches[0]).toBe(s.branches[0])
  expect(merged.entries).toHaveLength(s.entries.length + 1)
  expect(activeHistoryEntry(merged).merge?.sourceEntryId).toBe(s.branches[0].entries[1].id)
  const undone = reduce(merged, { type: 'UNDO' })
  expect(undone.present.adjustments.exposure).toBe(0)
  expect(reduce(undone, { type: 'REDO' }).present.adjustments.exposure).toBe(10)
})

test('conflicting fields require explicit choices; compatible edits still merge', () => {
  let { s, sourceId } = fork()
  s = set(s, 'exposure', 30)
  expect(planHistoryMerge(s, sourceId)!.conflicts.map((item) => item.id)).toEqual(['adjustment.exposure'])
  expect(merge(s, sourceId)).toBe(s)
  expect(merge(s, sourceId, { 'adjustment.exposure': 'target' }).present.adjustments.exposure).toBe(30)
  const resolved = merge(s, sourceId, { 'adjustment.exposure': 'source' })
  expect(resolved.present.adjustments).toMatchObject({ exposure: 10, contrast: 20 })
})

test('identical edits do not conflict and merging an ancestor does nothing', () => {
  let { s, sourceId } = fork()
  s = set(s, 'exposure', 10)
  expect(planHistoryMerge(s, sourceId)!.conflicts).toHaveLength(0)
  s = merge(s, sourceId)
  expect(planHistoryMerge(s, sourceId)!.alreadyMerged).toBe(true)
  expect(merge(s, sourceId)).toBe(s)
})

test('repeated merges use the last integrated source state, including after reopening', () => {
  let { s, sourceId } = fork()
  s = merge(s, sourceId)
  const targetId = s.activeBranchId
  s = set(s, 'exposure', 15)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId })
  s = reduce(s, { type: 'REDO' })
  s = set(s, 'temperature', 25)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  const archive = archiveHistory(s)
  s = reduce(initHistory(state()), { type: 'RESTORE_HISTORY', history: restoreHistory(JSON.parse(JSON.stringify(archive))) })
  const plan = planHistoryMerge(s, sourceId)!
  expect(plan.conflicts).toHaveLength(0)
  expect(plan.snapshot.adjustements).toMatchObject({ exposure: 15, contrast: 20, temperature: 25 })
  expect(merge(s, sourceId).present.adjustments.exposure).toBe(15)
})

test('merging from behind the tip forks instead of losing the existing future', () => {
  let { s, sourceId } = fork()
  s = set(s, 'temperature', 40)
  s = reduce(s, { type: 'UNDO' })
  const merged = merge(s, sourceId)
  expect(merged.branches).toHaveLength(3)
  expect(merged.branches[1].entries).toBe(s.branches[1].entries)
  expect(merged.present.adjustments.temperature).toBe(0)
  expect(merged.present.adjustments.exposure).toBe(10)
})

test('rejects unfinished gestures, stale merge plans and invalid sources', () => {
  let { s, sourceId } = fork()
  const plan = planHistoryMerge(s, sourceId)!
  const pending = reduce(s, { type: 'SET', key: 'exposure', value: 55 })
  expect(merge(pending, sourceId)).toBe(pending)
  s = set(s, 'temperature', 40)
  expect(reduce(s, { type: 'MERGE_HISTORY_BRANCH', sourceBranchId: sourceId, targetEntryId: plan.targetEntryId,
    sourceEntryId: plan.sourceEntryId, resolutions: {} })).toBe(s)
  expect(planHistoryMerge(s, s.activeBranchId)).toBeNull()
  expect(planHistoryMerge(s, 'missing')).toBeNull()
})

test('framing stays coherent and conflicting crops/rotations must be resolved as a block', () => {
  let { s, sourceId } = fork()
  const targetId = s.activeBranchId
  s = reduce(s, { type: 'ROTATE_CW' }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId }); s = reduce(s, { type: 'REDO' })
  s = reduce(s, { type: 'FLIP_H' }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  expect(planHistoryMerge(s, sourceId)!.conflicts.map((conflict) => conflict.id)).toEqual(['framing'])
  expect(merge(s, sourceId, { framing: 'source' }).present.orientation).toMatchObject({ quarterTurns: 0, flipH: true })
})

test('curves merge per channel, and conflicting points require a channel choice', () => {
  let { s, sourceId } = fork()
  const targetId = s.activeBranchId
  const red = [{ x: 0, y: 0 }, { x: 120, y: 140 }, { x: 255, y: 255 }]
  const green = [{ x: 0, y: 0 }, { x: 100, y: 150 }, { x: 255, y: 255 }]
  s = reduce(s, { type: 'SET_CURVE', channel: 'red', points: red }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId }); s = reduce(s, { type: 'REDO' })
  s = reduce(s, { type: 'SET_CURVE', channel: 'green', points: green }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  const merged = merge(s, sourceId)
  expect(merged.present.curves.red).toEqual(red)
  expect(merged.present.curves.green).toEqual(green)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId })
  s = reduce(s, { type: 'SET_CURVE', channel: 'red', points: green }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  expect(planHistoryMerge(s, sourceId)!.conflicts.map((item) => item.id)).toEqual(['curve.red'])
  expect(merge(s, sourceId, { 'curve.red': 'source' }).present.curves.red).toEqual(green)
})

test('invalid persisted merge ancestry is rejected', () => {
  const { s, sourceId } = fork()
  const merged = merge(s, sourceId)
  const archive = archiveHistory(merged)
  const mergeEntry = archive.nodes.find((node) => node.entry.merge)!.entry
  const root = archive.nodes.find((node) => node.parentId === null)!.entry
  // Mutate the deserialized payload, not the live reducer state.
  const damaged = JSON.parse(JSON.stringify(archive)) as typeof archive
  const damagedRoot = damaged.nodes.find((node) => node.entry.id === root.id)!
  damagedRoot.entry = { ...damagedRoot.entry, kind: 'merge', merge: {
    sourceBranchId: merged.activeBranchId, sourceEntryId: mergeEntry.id, baseEntryId: root.id,
  } }
  expect(restoreHistory(damaged)).toBeNull()
})


test('mask sets are resolved as a whole instead of mixing order, deletion and generated masks', () => {
  let { s, sourceId } = fork()
  const targetId = s.activeBranchId
  const ours = createMask('brush', 'Target mask')
  const theirs = createMask('linear', 'Source mask')
  s = reduce(s, { type: 'ADD_MASK', mask: ours }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId }); s = reduce(s, { type: 'REDO' })
  s = reduce(s, { type: 'ADD_MASK', mask: theirs }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  expect(planHistoryMerge(s, sourceId)!.conflicts.map((item) => item.id)).toEqual(['masks'])
  expect(merge(s, sourceId, { masks: 'source' }).present.masks).toEqual([theirs])
})
