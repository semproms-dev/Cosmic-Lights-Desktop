import { expect, test } from 'vitest'
import { activeHistoryEntry, hasNonDefaultEdits, initHistory, undoable, type HistoryState } from '../src/editor/editorHistory'
import { editorReducer } from '../src/editor/editorReducer'
import { archiveHistory, restoreHistory } from '../src/editor/historyPersistence'
import { planHistoryMerge, type MergeResolutions } from '../src/editor/historyMerge'
import { buildHistoryGraph } from '../src/editor/historyGraph'
import { createMask } from '../src/editor/masks'
import type { LoadedImage } from '../src/editor/image'
import { state } from './state'
const reduce = undoable(editorReducer)
const initial = () => initHistory({ ...state(), image: { width: 100, height: 100 } as LoadedImage })
const set = (s: HistoryState, key: string, value: number) => reduce(reduce(s, { type: 'SET', key, value }), { type: 'COMMIT' })
function forked() {
  let s = initial()
  s = set(s, 'exposure', 10); s = set(s, 'exposure', 20)
  s = reduce(s, { type: 'UNDO' }); return set(s, 'exposure', 30)
}
function merge(s: HistoryState, id: string, resolutions: MergeResolutions = {}) {
  const p = planHistoryMerge(s, id)!
  return reduce(s, { type: 'MERGE_HISTORY_BRANCH', sourceBranchId: id, targetEntryId: p.targetEntryId, sourceEntryId: p.sourceEntryId, resolutions })
}
function roundTrip(s: HistoryState) {
  return reduce(initial(), { type: 'RESTORE_HISTORY', history: restoreHistory(JSON.parse(JSON.stringify(archiveHistory(s)))) })
}

test('selecting a variant opens its tip while selecting a node inspects that exact step', () => {
  let s = forked()
  const source = s.branches[0], targetId = s.activeBranchId
  expect(source.cursorId).toBe(source.entries[1].id)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: source.id })
  expect(s.present.adjustments.exposure).toBe(20)
  expect(s.future).toHaveLength(0)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: source.id, entryId: source.entries[1].id })
  expect(s.present.adjustments.exposure).toBe(10)
  expect(s.future).toHaveLength(1)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  expect(s.present.adjustments.exposure).toBe(30)
})

test.each(['root', 'current', 'future', 'inactive'])('explicit creation from %s adds no fake checkpoint and preserves its source', (where) => {
  const s = forked(), source = s.branches[where === 'current' ? 1 : 0]
  const index = where === 'root' ? 0 : where === 'inactive' ? 1 : 2
  const created = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: source.id, entryId: source.entries[index].id })
  expect(created.branches).toHaveLength(3)
  s.branches.forEach((b, i) => expect(created.branches[i]).toBe(b))
  expect(created.entries).toHaveLength(index + 1)
  expect(created.checkpoint).toBe(source.entries[index].snapshot)
  expect(created.future).toHaveLength(0)
  expect(reduce(created, { type: 'COMMIT' })).toBe(created)
  expect(set(created, 'temperature', 40).branches).toHaveLength(3)
})

test('explicit identical branch heads and names survive disk round trip without duplicated snapshots', () => {
  let s = forked()
  const nodes = archiveHistory(s).nodes.length
  s = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: activeHistoryEntry(s).id })
  s = reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: s.activeBranchId, name: '  Cielo suave  ' })
  expect(archiveHistory(s).nodes).toHaveLength(nodes)
  const loaded = roundTrip(s)
  expect(loaded.branches[2].name).toBe('Cielo suave')
  expect(loaded.activeBranchId).toBe(s.activeBranchId)
  expect(loaded.branches[0].entries[1]).toBe(loaded.branches[2].entries[1])
})

test('local step deletion keeps the other path and graph connections valid', () => {
  let s = forked()
  const commonId = s.entries[1].id
  s = reduce(s, { type: 'DELETE_HISTORY_ENTRY', id: commonId })
  expect(s.branches[0].entries).toHaveLength(3)
  expect(s.entries).toHaveLength(2)
  expect(restoreHistory(archiveHistory(s))).not.toBeNull()
  const graph = buildHistoryGraph(s.branches)
  expect(graph.filter((n) => n.parentId === graph[0].id)).toHaveLength(2)
})

test('deleting a past edit removes its effect while preserving later edits and undo/redo', () => {
  let s = set(initial(), 'exposure', 20)
  const exposureId = activeHistoryEntry(s).id
  s = set(s, 'contrast', 15)
  s = reduce(s, { type: 'DELETE_HISTORY_ENTRY', id: exposureId })
  expect(s.present.adjustments).toMatchObject({ exposure: 0, contrast: 15 })
  expect(s.checkpoint.adjustements).toMatchObject({ exposure: 0, contrast: 15 })
  expect(reduce(s, { type: 'UNDO' }).present.adjustments).toMatchObject({ exposure: 0, contrast: 0 })
  expect(reduce(reduce(s, { type: 'UNDO' }), { type: 'REDO' }).present.adjustments).toEqual(s.present.adjustments)
  expect(roundTrip(s).present.adjustments).toEqual(s.present.adjustments)
})

test('a later value for the same control wins when deleting an earlier edit', () => {
  let s = set(initial(), 'exposure', 20)
  const id = activeHistoryEntry(s).id
  s = set(s, 'exposure', 30)
  s = reduce(s, { type: 'DELETE_HISTORY_ENTRY', id })
  expect(s.present.adjustments.exposure).toBe(30)
})

test('deleting a past edit rebases redo while keeping other variants unchanged', () => {
  let s = set(initial(), 'exposure', 20)
  const id = activeHistoryEntry(s).id
  s = set(s, 'contrast', 15)
  s = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: activeHistoryEntry(s).id })
  const other = s.branches[0]
  s = set(s, 'temperature', 12)
  s = reduce(s, { type: 'UNDO' })
  s = reduce(s, { type: 'DELETE_HISTORY_ENTRY', id })
  expect(s.branches[0]).toBe(other)
  expect(s.present.adjustments).toMatchObject({ exposure: 0, contrast: 15, temperature: 0 })
  expect(reduce(s, { type: 'REDO' }).present.adjustments).toMatchObject({ exposure: 0, contrast: 15, temperature: 12 })
  expect(roundTrip(s).present.adjustments).toEqual(s.present.adjustments)
})

test('active branch deletion selects a remaining tip; last branch and missing names are protected', () => {
  let s = forked()
  s = reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: s.activeBranchId })
  expect(s.present.adjustments.exposure).toBe(20)
  expect(s.future).toHaveLength(0)
  expect(reduce(s, { type: 'DELETE_HISTORY_BRANCH', id: s.activeBranchId })).toBe(s)
  expect(reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: s.activeBranchId, name: '  ' })).toBe(s)
  expect(reduce(s, { type: 'RENAME_HISTORY_BRANCH', id: s.activeBranchId, name: 'a'.repeat(81) })).toBe(s)
  s = roundTrip(s)
  s = reduce(s, { type: 'UNDO' })
  s = set(s, 'exposure', 40)
  expect(s.branches.map((b) => b.number)).toEqual([1, 3])
})

test('independent edits merge automatically and the result is one undoable step', () => {
  let s = set(initial(), 'exposure', 10)
  const sourceId = s.activeBranchId
  s = reduce(s, { type: 'UNDO' }); s = set(s, 'contrast', 20)
  const source = s.branches[0]
  expect(planHistoryMerge(s, sourceId)!.conflicts).toHaveLength(0)
  s = merge(s, sourceId)
  expect(s.present.adjustments).toMatchObject({ exposure: 10, contrast: 20 })
  expect(s.branches[0]).toBe(source)
  const undone = reduce(s, { type: 'UNDO' })
  expect(undone.present.adjustments.exposure).toBe(0)
  expect(reduce(undone, { type: 'REDO' }).present.adjustments.exposure).toBe(10)
  expect(planHistoryMerge(roundTrip(s), sourceId)!.alreadyMerged).toBe(true)
})

test('conflicts require explicit choices; unresolved and stale plans do nothing', () => {
  const s = forked(), sourceId = s.branches[0].id
  const p = planHistoryMerge(s, sourceId)!
  expect(p.conflicts.map((c) => c.id)).toEqual(['adjustment.exposure'])
  expect(merge(s, sourceId)).toBe(s)
  expect(merge(s, sourceId, { 'adjustment.exposure': 'target' }).present.adjustments.exposure).toBe(30)
  expect(merge(s, sourceId, { 'adjustment.exposure': 'source' }).present.adjustments.exposure).toBe(20)
  const changed = set(s, 'temperature', 10)
  expect(reduce(changed, { type: 'MERGE_HISTORY_BRANCH', sourceBranchId: sourceId, targetEntryId: p.targetEntryId,
    sourceEntryId: p.sourceEntryId, resolutions: { 'adjustment.exposure': 'source' } })).toBe(changed)
})

test('successive merges use the last integrated source state after reopening', () => {
  let s = forked(), sourceId = s.branches[0].id, targetId = s.activeBranchId
  s = merge(s, sourceId, { 'adjustment.exposure': 'source' })
  s = set(s, 'exposure', 45)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId }); s = reduce(s, { type: 'REDO' })
  s = set(s, 'temperature', 25)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId }); s = roundTrip(s)
  const p = planHistoryMerge(s, sourceId)!
  expect(p.conflicts).toHaveLength(0)
  expect(p.snapshot.adjustements).toMatchObject({ exposure: 45, temperature: 25 })
})

test('framing, masks and conflicting curves are kept coherent', () => {
  let s = forked(), sourceId = s.branches[0].id, targetId = s.activeBranchId
  s = reduce(s, { type: 'ROTATE_CW' }); s = reduce(s, { type: 'ADD_MASK', mask: createMask('brush', 'Target') })
  s = reduce(s, { type: 'SET_CURVE', channel: 'red', points: [{ x: 0, y: 1 }, { x: 255, y: 255 }] }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: sourceId }); s = reduce(s, { type: 'REDO' })
  s = reduce(s, { type: 'FLIP_H' }); s = reduce(s, { type: 'ADD_MASK', mask: createMask('linear', 'Source') })
  s = reduce(s, { type: 'SET_CURVE', channel: 'red', points: [{ x: 0, y: 5 }, { x: 255, y: 255 }] }); s = reduce(s, { type: 'COMMIT' })
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: targetId })
  expect(planHistoryMerge(s, sourceId)!.conflicts.map((c) => c.id)).toEqual(['adjustment.exposure', 'curve.red', 'framing', 'masks'])
})

test('reset of an edited initial snapshot leaves only the initial history node', () => {
  const s = initHistory({ ...initial().present, adjustments: { ...state().adjustments, exposure: 25 } })
  expect(s.past).toHaveLength(0)
  const reset = reduce(s, { type: 'RESET_IMAGE' })
  expect(hasNonDefaultEdits(reset.present)).toBe(false)
  expect(reset.entries).toHaveLength(1)
  expect(reset.past).toHaveLength(0)
  expect(reduce(reset, { type: 'UNDO' })).toBe(reset)
  expect(roundTrip(reset).present.adjustments.exposure).toBe(0)
})

test('reset clears branches, redo and pending edits, including persisted graph nodes', () => {
  let s = forked()
  s = reduce(s, { type: 'UNDO' })
  s = reduce(s, { type: 'SET', key: 'contrast', value: 12 })
  const reset = reduce(s, { type: 'RESET_IMAGE' })
  expect(reset.present.image).toBe(s.present.image)
  expect(hasNonDefaultEdits(reset.present)).toBe(false)
  expect(reset.branches).toHaveLength(1)
  expect(reset.entries).toHaveLength(1)
  expect(reset.past).toHaveLength(0)
  expect(reset.future).toHaveLength(0)
  expect(reset.nextBranchNumber).toBe(2)
  expect(archiveHistory(reset).nodes).toHaveLength(1)
  expect(roundTrip(reset).branches).toHaveLength(1)
  expect(reduce(reset, { type: 'COMMIT' })).toBe(reset)
  expect(reduce(reset, { type: 'REDO' })).toBe(reset)
})

test.each(['cursor', 'cycle', 'dangling', 'name', 'snapshot', 'counter', 'merge-cycle'])('invalid archives are rejected: %s', (damage) => {
  const archive = JSON.parse(JSON.stringify(archiveHistory(forked()))) as ReturnType<typeof archiveHistory>
  if (damage === 'cursor') archive.branches[0].cursorId = 'missing'
  if (damage === 'cycle') archive.nodes[0].parentId = archive.nodes[1].id
  if (damage === 'dangling') archive.branches[0].nodeIds.push('missing')
  if (damage === 'name') archive.branches[0].name = ' '
  if (damage === 'snapshot') archive.nodes[0].entry.snapshot.curves.rgb = []
  if (damage === 'counter') archive.nextBranchNumber = 1
  if (damage === 'merge-cycle') {
    archive.nodes[0].entry.kind = 'merge'
    archive.nodes[0].entry.merge = { sourceBranchId: archive.branches[0].id,
      sourceEntryId: archive.nodes[1].entry.id, baseEntryId: archive.nodes[0].entry.id }
  }
  expect(restoreHistory(archive)).toBeNull()
})


test('selecting the current variant exits inspection and subsequent edits keep its identity', () => {
  let s = forked()
  const id = s.activeBranchId
  s = reduce(s, { type: 'JUMP_TO_HISTORY', id: s.entries[1].id })
  expect(s.future).toHaveLength(1)
  expect(reduce(s, { type: 'COMMIT' })).toBe(s)
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id })
  expect(s.present.adjustments.exposure).toBe(30)
  expect(s.future).toHaveLength(0)
  s = set(s, 'exposure', 45)
  expect(s.activeBranchId).toBe(id)
  expect(s.branches).toHaveLength(2)
})

test('experimenting in a new branch and returning to the original continues its latest state', () => {
  let s = set(set(initial(), 'exposure', 10), 'exposure', 20)
  const originalId = s.activeBranchId
  const pastId = s.entries[1].id
  s = reduce(s, { type: 'JUMP_TO_HISTORY', id: pastId })
  s = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: originalId, entryId: pastId })
  s = set(s, 'exposure', 15)
  const experiment = s.branches[1]
  s = reduce(s, { type: 'SWITCH_HISTORY_BRANCH', id: originalId })
  expect(s.present.adjustments.exposure).toBe(20)
  s = set(s, 'exposure', 25)
  expect(s.activeBranchId).toBe(originalId)
  expect(s.branches).toHaveLength(2)
  expect(s.branches[1]).toBe(experiment)
  expect(s.entries.map((entry) => entry.snapshot.adjustements.exposure)).toEqual([0, 10, 20, 25])
})

function atBranchLimit() {
  let s = initial()
  for (let i = 1; i < 5; i++) s = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: s.entries[0].id })
  return s
}

test('resetting history preserves the current image and edits while discarding all branches and redo', () => {
  let s = forked()
  s = reduce(s, { type: 'UNDO' })
  s = reduce(s, { type: 'SET', key: 'contrast', value: 12 })
  const reset = reduce(s, { type: 'RESET_HISTORY' })
  expect(reset.present).toBe(s.present)
  expect(reset.entries).toHaveLength(1)
  expect(reset.branches).toHaveLength(1)
  expect(reset.past).toHaveLength(0)
  expect(reset.future).toHaveLength(0)
  expect(reduce(reset, { type: 'COMMIT' })).toBe(reset)
  expect(roundTrip(reset).present.adjustments).toEqual(s.present.adjustments)
})

test('at most five variants can be created and deleting one frees capacity', () => {
  const s = atBranchLimit()
  const blocked = reduce(s, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: s.activeBranchId, entryId: s.entries[0].id })
  expect(blocked.branches).toHaveLength(5)
  expect(blocked.branchLimitAttempts).toBe(1)
  const deleted = reduce(blocked, { type: 'DELETE_HISTORY_BRANCH', id: blocked.branches[0].id })
  const created = reduce(deleted, { type: 'CREATE_HISTORY_BRANCH', sourceBranchId: deleted.activeBranchId, entryId: deleted.entries[0].id })
  expect(created.branches).toHaveLength(5)
  expect(created.branchLimitAttempts).toBe(1)
})

test('editing the past at the variant limit preserves edits and redo without a sixth branch', () => {
  let s = set(atBranchLimit(), 'exposure', 20)
  s = reduce(s, { type: 'UNDO' })
  const blocked = reduce(s, { type: 'SET', key: 'exposure', value: 30 })
  expect(blocked.branchLimitAttempts).toBe(1)
  expect(blocked.present).toBe(s.present)
  expect(blocked.future).toBe(s.future)
  expect(blocked.branches).toHaveLength(5)
  expect(set(reduce(blocked, { type: 'REDO' }), 'exposure', 40).present.adjustments.exposure).toBe(40)
})
