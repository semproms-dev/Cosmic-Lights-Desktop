import { CHANNELS } from './curves'
import type { HistoryState } from './editorHistory'
import { describeHistoryDiff, type HistoryChange, type HistoryEntry, type HistorySlice } from './historyDiff'

export type MergeChoice = 'target' | 'source'
export type MergeResolutions = Record<string, MergeChoice>
export interface MergeConflict {
  id: string
  labelKey: string
  subjectKey?: string
  target: unknown
  source: unknown
  targetChanges?: HistoryChange[]
  sourceChanges?: HistoryChange[]
}
export interface HistoryMergePlan {
  sourceBranchId: string
  sourceNumber: number
  sourceName?: string
  targetEntryId: string
  sourceEntryId: string
  baseEntryId: string
  alreadyMerged: boolean
  conflicts: MergeConflict[]
  snapshot: HistorySlice
}

/** Structural equality ignores object key order, including snapshots from disk. */
export function mergeValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => mergeValuesEqual(v, b[i]))
  }
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  return Object.keys(left).length === Object.keys(right).length
    && Object.keys(left).every((key) => Object.prototype.hasOwnProperty.call(right, key) && mergeValuesEqual(left[key], right[key]))
}

/** Includes source ancestry of earlier merges, so repeated merges use the last integrated source state. */
function ancestry(state: HistoryState, startId: string): Set<string> {
  const parents = new Map<string, Set<string>>()
  for (const branch of state.branches) {
    branch.entries.forEach((entry, index) => {
      const links = parents.get(entry.id) ?? new Set<string>()
      if (index > 0) links.add(branch.entries[index - 1].id)
      if (entry.merge) links.add(entry.merge.sourceEntryId)
      parents.set(entry.id, links)
    })
  }
  const seen = new Set<string>()
  const pending = [startId]
  while (pending.length) {
    const id = pending.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    pending.push(...(parents.get(id) ?? []))
  }
  return seen
}

/** Source is its tip; target is the selected checkpoint, never an unfinished gesture. */
export function planHistoryMerge(state: HistoryState, sourceBranchId: string, resolutions: MergeResolutions = {}): HistoryMergePlan | null {
  const source = state.branches.find((branch) => branch.id === sourceBranchId)
  if (!source || sourceBranchId === state.activeBranchId) return null
  const target = state.entries[state.past.length]
  const sourceTip = source.entries[source.entries.length - 1]
  const ancestors = ancestry(state, target.id)
  // Walk the source's path from its tip to find its latest shared checkpoint,
  // including a source tip integrated by an earlier merge.
  const base: HistoryEntry | undefined = [...source.entries].reverse().find((entry) => ancestors.has(entry.id))
  if (!base) return null
  const conflicts: MergeConflict[] = []
  function pick<T>(id: string, labelKey: string, before: T, ours: T, theirs: T, subjectKey?: string): T {
    if (mergeValuesEqual(ours, theirs) || mergeValuesEqual(theirs, before)) return ours
    if (mergeValuesEqual(ours, before)) return theirs
    conflicts.push({ id, labelKey, subjectKey, target: ours, source: theirs })
    return resolutions[id] === 'source' ? theirs : ours
  }
  const adjustments: Record<string, number> = {}
  const a = base.snapshot, b = target.snapshot, c = sourceTip.snapshot
  for (const key of new Set([...Object.keys(a.adjustements), ...Object.keys(b.adjustements), ...Object.keys(c.adjustements)])) {
    const value = pick(`adjustment.${key}`, key, a.adjustements[key], b.adjustements[key], c.adjustements[key])
    if (value !== undefined) adjustments[key] = value
  }
  const curves = { ...b.curves }
  for (const channel of CHANNELS) {
    curves[channel] = pick(`curve.${channel}`, 'history.mergeCurve', a.curves[channel], b.curves[channel], c.curves[channel], `curves.${channel}`)
  }
  // Framing and masks are coherent blocks: don't assemble invalid combinations
  // of a crop/transform, mask order, geometry, prompt or deletion/edit pair.
  const framing = (slice: HistorySlice) => ({
    cropRegion: slice.cropRegion, cropRatio: slice.cropRatio, cropOrientation: slice.cropOrientation,
    orientation: slice.orientation, geometry: slice.geometry,
  })
  const frame = pick('framing', 'history.mergeFraming', framing(a), framing(b), framing(c))
  const masks = pick('masks', 'history.mergeMasks', a.masks, b.masks, c.masks)
  for (const conflict of conflicts) {
    const kinds = conflict.id === 'masks' ? ['mask'] : conflict.id === 'framing' ? ['crop', 'orientation', 'geometry'] : []
    if (kinds.length) {
      conflict.targetChanges = describeHistoryDiff(a, b).filter((change) => kinds.includes(change.kind))
      conflict.sourceChanges = describeHistoryDiff(a, c).filter((change) => kinds.includes(change.kind))
    }
  }
  return {
    sourceBranchId, sourceNumber: source.number, sourceName: source.name, targetEntryId: target.id, sourceEntryId: sourceTip.id,
    baseEntryId: base.id, alreadyMerged: ancestors.has(sourceTip.id), conflicts,
    snapshot: { ...b, adjustements: adjustments, curves, masks, ...frame },
  }
}
