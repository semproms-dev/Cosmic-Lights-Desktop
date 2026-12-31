import { expect, test } from 'vitest'
import { activeHistoryEntry, hasNonDefaultEdits, initHistory, MAX_BRANCH_NAME_LENGTH, undoable, type HistoryState } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { planHistoryMerge } from '../src/editor/historyMerge'
import { archiveHistory, restoreHistory } from '../src/editor/historyPersistence'
import { createMask } from '../src/editor/masks'
import type { LoadedImage } from '../src/editor/image'
import { state } from './state'
const reduce = undoable(editorReducer)
const commitExposure = (s: HistoryState, value: number) => reduce(reduce(s, { type: 'SET', key: 'exposure', value }), { type: 'COMMIT' })
function forked() {
  let s = initHistory({ ...state(), image: { width: 100, height: 100 } as LoadedImage })
  s = commitExposure(s, 10)
  s = commitExposure(s, 20)
  s = reduce(s, { type: 'UNDO' })
  return commitExposure(s, 30)
}

test('renames preserve the image, cursor, identities and shared nodes, including after reopening', () => {
  const original = forked()
  const renamed = reduce(original, { type: 'RENAME_HISTORY_BRANCH', id: original.activeBranchId, name: '  Cielo suave  ' })
  expect(renamed.branches[1].name).toBe('Cielo suave')
  expect(renamed.present).toBe(original.present)
  expect(renamed.entries).toBe(original.entries)
  expect(activeHistoryEntry(renamed).id).toBe(activeHistoryEntry(original).id)
  const restored = restoreHistory(JSON.parse(JSON.stringify(archiveHistory(renamed))))!
  expect(restored.branches[1].name).toBe('Cielo suave')
  expect(restored.branches[0].entries[1]).toBe(restored.branches[1].entries[1])
})

test('refuses missing, empty and oversized names', () => {
  const s = forked()
  for (const name of ['', '   ', 'a'.repeat(MAX_BRANCH_NAME_LENGTH + 1)]) {
    expect(reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: s.activeBranchId, name })).toBe(s)
  }
  expect(reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: 'missing', name: 'Name' })).toBe(s)
})

test('deleting an inactive branch leaves the photo and active path untouched', () => {
  const s = forked()
  const deleted = reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: s.branches[0].id })
  expect(deleted.branches).toHaveLength(1)
  expect(deleted.present).toBe(s.present)
  expect(deleted.entries).toBe(s.entries)
  expect(restoreHistory(JSON.parse(JSON.stringify(archiveHistory(deleted))))).not.toBeNull()
})

test('deleting the active branch restores a remaining cursor and its redo path', () => {
  const s = forked()
  const deleted = reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: s.activeBranchId })
  expect(deleted.activeBranchId).toBe(s.branches[0].id)
  expect(deleted.present.adjustments.exposure).toBe(10)
  expect(deleted.future).toHaveLength(1)
  expect(reduce(deleted, { type: 'REDO' }).present.adjustments.exposure).toBe(20)
  expect(reduce(deleted, { type: 'DELETE_HISTORY_BRANCH', id: deleted.activeBranchId })).toBe(deleted)
  expect(reduce(deleted, { type: 'DELETE_HISTORY_BRANCH', id: 'missing' })).toBe(deleted)
})

test('deleted branch numbers are not reused, including after reopening', () => {
  let s = forked()
  s = reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: s.activeBranchId })
  s = reduce(initHistory(state()), { type: 'RESTORE_HISTORY', history: restoreHistory(JSON.parse(JSON.stringify(archiveHistory(s)))) })
  s = commitExposure(s, 40)
  expect(s.branches.map((branch) => branch.number)).toEqual([1, 3])
})

test('old archives without names or a counter still load and invalid names/counters are rejected', () => {
  const archive = archiveHistory(forked())
  delete archive.nextBranchNumber
  const restored = restoreHistory(JSON.parse(JSON.stringify(archive)))!
  expect(restored.nextBranchNumber).toBe(3)
  archive.branches[0].name = '  '
  expect(restoreHistory(archive)).toBeNull()
  delete archive.branches[0].name
  archive.nextBranchNumber = 1
  expect(restoreHistory(archive)).toBeNull()
})

test('full reset is one undoable step and keeps other branches', () => {
  let s = forked()
  s = reduce(s, { type: 'SET_CURVE', channel: 'red', points: [{ x: 0, y: 10 }, { x: 255, y: 230 }] })
  s = reduce(s, { type: 'SET_CROP', cropRegion: { x: 1, y: 2, width: 30, height: 40 } })
  s = reduce(s, { type: 'SET_CROP_RATIO', ratio: '16:9' })
  s = reduce(s, { type: 'ROTATE_CW' })
  s = reduce(s, { type: 'SET_GEOMETRY', key: 'distortion', value: 25 })
  s = reduce(s, { type: 'ADD_MASK', mask: createMask('brush', 'Mask') })
  s = reduce(s, { type: 'COMMIT' })
  const previous = s
  s = reduce(s, { type: 'OPEN_RESET_DIALOG' })
  s = reduce(s, { type: 'RESET_IMAGE' })
  expect(hasNonDefaultEdits(s.present)).toBe(false)
  expect(s.present.image).toBe(previous.present.image)
  expect(s.present.resetDialogOpen).toBe(false)
  expect(s.present.imageDirty).toBe(false)
  expect(s.branches[0]).toBe(previous.branches[0])
  expect(s.entries).toHaveLength(previous.entries.length + 1)
  expect(activeHistoryEntry(s).labelKey).toBe('history.imageReset')
  const undone = reduce(s, { type: 'UNDO' })
  expect(undone.checkpoint).toEqual(previous.checkpoint)
  expect(undone.present.imageDirty).toBe(true)
  expect(hasNonDefaultEdits(reduce(undone, { type: 'REDO' }).present)).toBe(false)
})

test('reset of an edited initial snapshot works with no undo stack and captures unfinished gestures', () => {
  const s = initHistory({ ...state(), image: { width: 100, height: 100 } as LoadedImage,
    adjustments: { ...state().adjustments, exposure: 25 } })
  expect(s.past).toHaveLength(0)
  const reset = reduce(s, { type: 'RESET_IMAGE' })
  expect(reset.past).toHaveLength(1)
  expect(reset.present.adjustments.exposure).toBe(0)
  expect(reduce(reset, { type: 'UNDO' }).present.adjustments.exposure).toBe(25)
  const pending = reduce(s, { type: 'SET', key: 'exposure', value: 35 })
  expect(reduce(reduce(pending, { type: 'RESET_IMAGE' }), { type: 'UNDO' }).present.adjustments.exposure).toBe(35)
})

test('resetting behind a branch tip preserves its future in the previous variant', () => {
  let s = forked()
  s = reduce(s, { type: 'UNDO' })
  const branch = s.branches[1]
  s = reduce(s, { type: 'RESET_IMAGE' })
  expect(s.branches).toHaveLength(3)
  expect(s.branches[1]).toBe(branch)
  expect(s.present.adjustments.exposure).toBe(0)
})


test('deleting a merge source retains the applied result and its persisted history', () => {
  let s = forked()
  const sourceId = s.branches[0].id
  s = reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: sourceId, name: 'Source' })
  const plan = planHistoryMerge(s, sourceId)!
  s = reduce(s, { type: 'MERGE_HISTORY_BRANCH', sourceBranchId: sourceId,
    targetEntryId: plan.targetEntryId, sourceEntryId: plan.sourceEntryId,
    resolutions: { 'adjustment.exposure': 'source' } })
  expect(activeHistoryEntry(s).labelKey).toBe('history.mergedNamed')
  const snapshot = s.checkpoint
  s = reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: sourceId })
  expect(s.checkpoint).toBe(snapshot)
  expect(restoreHistory(JSON.parse(JSON.stringify(archiveHistory(s))))).not.toBeNull()
})

test.each(['root', 'current', 'future', 'inactive'])('explicit creation from %s shares the prefix without adding a checkpoint', (location) => {
  const s = forked()
  const source = s.branches[location === 'current' ? 1 : 0]
  const index = location === 'root' ? 0 : location === 'inactive' ? 1 : 2
  const entry = source.entries[index]
  const created = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: source.id, entryId: entry.id })
  expect(created.branches).toHaveLength(3)
  s.branches.forEach((branch, i) => expect(created.branches[i]).toBe(branch))
  expect(created.activeBranchId).toBe(created.branches[2].id)
  expect(created.activeBranchId).not.toBe(source.id)
  expect(created.branches[2].number).toBe(s.nextBranchNumber)
  expect(created.nextBranchNumber).toBe(s.nextBranchNumber + 1)
  expect(created.entries).toHaveLength(index + 1)
  expect(created.entries[index]).toBe(entry)
  expect(created.checkpoint).toBe(entry.snapshot)
  expect(created.present.adjustments).toBe(entry.snapshot.adjustements)
  expect(created.future).toHaveLength(0)
  expect(reduce(created, { type: 'COMMIT' })).toBe(created)
})

test('the first edit extends an explicitly created branch without creating another variant', () => {
  const s = forked()
  const source = s.branches[0]
  let created = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: source.id, entryId: source.entries[1].id })
  const id = created.activeBranchId
  created = commitExposure(created, 45)
  expect(created.branches).toHaveLength(3)
  expect(created.activeBranchId).toBe(id)
  expect(created.entries).toHaveLength(3)
  expect(created.branches[0]).toBe(source)
  expect(source.entries[2].snapshot.adjustements.exposure).toBe(20)
})

test('explicit branches with identical heads survive persistence and independent navigation', () => {
  const s = forked()
  const entry = activeHistoryEntry(s)
  let created = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: entry.id })
  const id = created.activeBranchId
  const archive = archiveHistory(created)
  expect(archive.nodes).toHaveLength(archiveHistory(s).nodes.length)
  created = reduce(initHistory(state()), { type: 'RESTORE_HISTORY', history: restoreHistory(JSON.parse(JSON.stringify(archive))) })
  expect(created.activeBranchId).toBe(id)
  expect(created.entries[2].id).toBe(entry.id)
  const source = created.branches[1]
  created = reduce(created, { type: 'UNDO' })
  expect(created.branches[1]).toBe(source)
  expect(created.branches[2].cursorId).not.toBe(source.cursorId)
})

test('explicit creation rejects missing nodes and unfinished gestures without losing live edits', () => {
  const s = forked()
  expect(reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: 'missing', entryId: activeHistoryEntry(s).id })).toBe(s)
  expect(reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: 'missing' })).toBe(s)
  const pending = reduce(s, { type: 'SET', key: 'exposure', value: 55 })
  expect(reduce(pending, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: activeHistoryEntry(s).id })).toBe(pending)
  expect(pending.present.adjustments.exposure).toBe(55)
})
