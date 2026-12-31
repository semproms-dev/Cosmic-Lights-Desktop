import { expect, test } from 'vitest'
import { activeHistoryEntry, editSnapshotOf, initHistory, undoable } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { archiveHistory, restoreHistory } from '../src/editor/historyPersistence'
import { buildHistoryGraph } from '../src/editor/historyGraph'
import { state } from './state'

const reduce = undoable(editorReducer)
function forked() {
  let history = initHistory(state())
  history = reduce(history, { type: 'SET', key: 'exposure', value: 10 })
  history = reduce(history, { type: 'COMMIT' })
  history = reduce(history, { type: 'ROTATE_CW' })
  history = reduce(history, { type: 'COMMIT' })
  history = reduce(history, { type: 'UNDO' })
  history = reduce(history, { type: 'SET', key: 'exposure', value: 30 })
  return reduce(history, { type: 'COMMIT' })
}

test('round trip stores common nodes once and restores variants, cursors, snapshots and redo', () => {
  const original = forked()
  const archive = archiveHistory(original)
  expect(archive.nodes).toHaveLength(4)
  expect(archive.branches[0].nodeIds.slice(0, 2)).toEqual(archive.branches[1].nodeIds.slice(0, 2))
  const restored = restoreHistory(JSON.parse(JSON.stringify(archive)))!
  expect(restored).not.toBeNull()
  let history = reduce(initHistory(state()), { type: 'RESTORE_HISTORY', history: restored })
  expect(history.activeBranchId).toBe(original.activeBranchId)
  expect(editSnapshotOf(history.present)).toEqual(editSnapshotOf(original.present))
  expect(history.branches[0].entries[1]).toBe(history.branches[1].entries[1])
  history = reduce(history, { type: 'SWITCH_HISTORY_BRANCH', id: original.branches[0].id })
  expect(history.present.adjustments.exposure).toBe(10)
  expect(history.present.orientation.quarterTurns).toBe(0)
  history = reduce(history, { type: 'REDO' })
  expect(history.present.orientation.quarterTurns).toBe(1)
})

test('local deletion creates separate connections while retaining the other variant', () => {
  let history = forked()
  const commonId = history.entries[1].id
  history = reduce(history, { type: 'DELETE_HISTORY_ENTRY', id: commonId })
  const restored = restoreHistory(JSON.parse(JSON.stringify(archiveHistory(history))))!
  expect(restored.branches[0].entries).toHaveLength(3)
  expect(restored.branches[1].entries).toHaveLength(2)
  const graph = buildHistoryGraph(restored.branches)
  expect(graph.filter((node) => node.parentId === null)).toHaveLength(1)
  const root = graph[0]
  expect(graph.filter((node) => node.parentId === root.id)).toHaveLength(2)
  expect(graph.map((node) => node.entry.id)).toContain(commonId)
})

test('a node in another branch is selected in one operation without losing the previous cursor', () => {
  let history = forked()
  const previous = activeHistoryEntry(history).id
  const branch = history.branches[0]
  history = reduce(history, { type: 'SWITCH_HISTORY_BRANCH', id: branch.id, entryId: branch.entries[2].id })
  expect(history.present.orientation.quarterTurns).toBe(1)
  expect(history.branches[1].cursorId).toBe(previous)
  expect(reduce(history, { type: 'SWITCH_HISTORY_BRANCH', id: branch.id, entryId: 'missing' })).toBe(history)
})

test('legacy snapshot becomes the initial checkpoint instead of undoing to an unrelated default', () => {
  let history = initHistory(state())
  history = reduce(history, { type: 'RESTORE_EDIT_SNAPSHOT', snapshot: {
    ...editSnapshotOf(state()), adjustments: { ...state().adjustments, exposure: 25 },
  } })
  history = reduce(history, { type: 'RESTORE_HISTORY', history: null })
  expect(reduce(history, { type: 'COMMIT' })).toBe(history)
  expect(history.checkpoint.adjustements.exposure).toBe(25)
  expect(history.entries).toHaveLength(1)
})

test.each(['cursor', 'cycle', 'dangling', 'duplicate', 'snapshot', 'versionless', 'unused'])('rejects invalid archives: %s', (damage) => {
  const archive = archiveHistory(forked())
  if (damage === 'cursor') archive.branches[0].cursorId = 'missing'
  if (damage === 'cycle') archive.nodes[0].parentId = archive.nodes[1].id
  if (damage === 'dangling') archive.branches[0].nodeIds.push('missing')
  if (damage === 'duplicate') archive.branches.push(archive.branches[0])
  if (damage === 'snapshot') archive.nodes[0].entry.snapshot.curves.rgb = []
  if (damage === 'unused') archive.branches.pop()
  expect(restoreHistory(damage === 'versionless' ? {} : archive)).toBeNull()
})
