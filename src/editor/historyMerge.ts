import { CHANNELS } from './curves'
import { describeHistoryDiff, type HistoryChange, type HistorySlice } from './historyDiff'
import type { HistoryState } from './editorHistory'

export type MergeResolutions = Record<string, 'target' | 'source'>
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

export function historyValuesEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b)
    && a.length === b.length && a.every((v, i) => historyValuesEqual(v, b[i]))
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every((key) =>
    Object.prototype.hasOwnProperty.call(right, key) && historyValuesEqual(left[key], right[key]))
}

/** Include second parents, so later merges respect previously integrated source edits. */
function ancestry(state: HistoryState, start: string): Set<string> {
  const parents = new Map<string, Set<string>>()
  for (const branch of state.branches) branch.entries.forEach((entry, index) => {
    const links = parents.get(entry.id) ?? new Set<string>()
    if (index) links.add(branch.entries[index - 1].id)
    if (entry.merge) links.add(entry.merge.sourceEntryId)
    parents.set(entry.id, links)
  })
  const seen = new Set<string>(), pending = [start]
  while (pending.length) {
    const id = pending.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    pending.push(...(parents.get(id) ?? []))
  }
  return seen
}

export function planHistoryMerge(state: HistoryState, sourceBranchId: string, resolutions: MergeResolutions = {}): HistoryMergePlan | null {
  const source = state.branches.find((branch) => branch.id === sourceBranchId)
  if (!source || sourceBranchId === state.activeBranchId) return null
  const target = state.entries[state.past.length], tip = source.entries[source.entries.length - 1]
  const ancestors = ancestry(state, target.id)
  const base = [...source.entries].reverse().find((entry) => ancestors.has(entry.id))
  if (!base) return null
  const a = base.snapshot, b = target.snapshot, c = tip.snapshot
  const conflicts: MergeConflict[] = []
  function pick<T>(id: string, labelKey: string, before: T, ours: T, theirs: T, subjectKey?: string): T {
    if (historyValuesEqual(ours, theirs) || historyValuesEqual(theirs, before)) return ours
    if (historyValuesEqual(ours, before)) return theirs
    conflicts.push({ id, labelKey, subjectKey, target: ours, source: theirs })
    return resolutions[id] === 'source' ? theirs : ours
  }
  const adjustements: Record<string, number> = {}
  for (const key of new Set([...Object.keys(a.adjustements), ...Object.keys(b.adjustements), ...Object.keys(c.adjustements)])) {
    const value = pick(`adjustment.${key}`, key, a.adjustements[key], b.adjustements[key], c.adjustements[key])
    if (value !== undefined) adjustements[key] = value
  }
  const curves = { ...b.curves }
  for (const channel of CHANNELS) curves[channel] = pick(`curve.${channel}`, 'history.mergeCurve', a.curves[channel], b.curves[channel], c.curves[channel], `curves.${channel}`)
  // Coherent blocks avoid mixing crop coordinates/transforms or mask ordering/deletions.
  const framing = (s: HistorySlice) => ({ cropRegion: s.cropRegion, cropRatio: s.cropRatio,
    cropOrientation: s.cropOrientation, orientation: s.orientation, geometry: s.geometry })
  const frame = pick('framing', 'history.mergeFraming', framing(a), framing(b), framing(c))
  const masks = pick('masks', 'history.mergeMasks', a.masks, b.masks, c.masks)
  for (const conflict of conflicts) {
    const kinds = conflict.id === 'masks' ? ['mask'] : conflict.id === 'framing' ? ['crop', 'orientation', 'geometry'] : []
    if (kinds.length) {
      conflict.targetChanges = describeHistoryDiff(a, b).filter((change) => kinds.includes(change.kind))
      conflict.sourceChanges = describeHistoryDiff(a, c).filter((change) => kinds.includes(change.kind))
    }
  }
  return { sourceBranchId, sourceNumber: source.number, sourceName: source.name, targetEntryId: target.id,
    sourceEntryId: tip.id, baseEntryId: base.id, alreadyMerged: ancestors.has(tip.id), conflicts,
    snapshot: { ...b, adjustements, curves, masks, ...frame } }
}
