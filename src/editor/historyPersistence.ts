import type { HistoryBranch, HistoryState } from './editorHistory'
import type { HistoryEntry } from './historyDiff'
import { buildHistoryGraph } from './historyGraph'
import { isEditSnapshot, isRecord } from './snapshotValidation'
export interface HistoryArchive {
  nodes: { id: string; parentId: string | null; entry: HistoryEntry }[]
  branches: { id: string; name?: string; number: number; nodeIds: string[]; cursorId: string }[]
  activeBranchId: string
  nextBranchNumber?: number
}
export interface RestoredHistory { branches: HistoryBranch[]; activeBranchId: string; nextBranchNumber?: number }
export function archiveHistory(state: HistoryState): HistoryArchive {
  const graph = buildHistoryGraph(state.branches), paths = new Map(state.branches.map((b) => [b.id, [] as string[]]))
  for (const node of graph) for (const id of node.branchIds) paths.get(id)!.push(node.id)
  return { nodes: graph.map(({ id, parentId, entry }) => ({ id, parentId, entry })),
    branches: state.branches.map(({ id, name, number, cursorId }) => ({ id, ...(name ? { name } : {}), number, cursorId, nodeIds: paths.get(id)! })),
    activeBranchId: state.activeBranchId, nextBranchNumber: state.nextBranchNumber }
}
const kinds = ['merge', 'image', 'adjustment', 'curve', 'crop', 'mask', 'orientation', 'geometry', 'preset', 'reset']
function isChange(v: unknown): boolean {
  return isRecord(v) && kinds.includes(String(v.kind)) && typeof v.labelKey === 'string'
    && (v.subjectKey === undefined || typeof v.subjectKey === 'string')
    && (v.controlKey === undefined || typeof v.controlKey === 'string')
    && (v.labelParams === undefined || (isRecord(v.labelParams) && Object.values(v.labelParams).every((p) =>
      typeof p === 'string' || (typeof p === 'number' && Number.isFinite(p)))))
}
function isEntry(v: unknown): v is HistoryEntry {
  if (!isRecord(v) || !isRecord(v.snapshot)) return false
  const m = v.merge
  return typeof v.id === 'string' && !!v.id && typeof v.timestamp === 'number' && Number.isFinite(v.timestamp)
    && isChange(v) && Array.isArray(v.changes) && v.changes.every(isChange)
    && ((v.kind === 'merge') === (m !== undefined))
    && (m === undefined || (isRecord(m) && ['sourceBranchId', 'sourceEntryId', 'baseEntryId'].every((k) => typeof m[k] === 'string') && m.sourceEntryId !== v.id))
    && isEditSnapshot({ ...v.snapshot, adjustments: v.snapshot.adjustements })
}
/** Validate nested edits, references, cursors, counter and the complete two-parent graph. */
export function restoreHistory(value: unknown): RestoredHistory | null {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !value.nodes.length || !Array.isArray(value.branches)
    || !value.branches.length || typeof value.activeBranchId !== 'string') return null
  const nodes = new Map<string, HistoryArchive['nodes'][number]>()
  for (const n of value.nodes) {
    if (!isRecord(n) || typeof n.id !== 'string' || nodes.has(n.id)
      || (n.parentId !== null && typeof n.parentId !== 'string') || !isEntry(n.entry)) return null
    nodes.set(n.id, { id: n.id, parentId: n.parentId, entry: n.entry })
  }
  if ([...nodes.values()].filter((n) => n.parentId === null).length !== 1) return null
  const branches: HistoryBranch[] = [], ids = new Set<string>(), numbers = new Set<number>(), reachable = new Set<string>()
  const branchNodes = new Map<string, Map<string, string>>()
  for (const b of value.branches) {
    if (!isRecord(b) || typeof b.id !== 'string' || ids.has(b.id)
      || (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80))
      || typeof b.number !== 'number' || !Number.isSafeInteger(b.number) || b.number < 1 || numbers.has(b.number)
      || typeof b.cursorId !== 'string' || !Array.isArray(b.nodeIds) || !b.nodeIds.length) return null
    ids.add(b.id); numbers.add(b.number)
    const entries: HistoryEntry[] = [], path = new Map<string, string>()
    let previous: string | null = null
    for (const id of b.nodeIds) {
      if (typeof id !== 'string') return null
      const n = nodes.get(id)
      if (!n || n.parentId !== previous || path.has(n.entry.id)) return null
      entries.push(n.entry); path.set(n.entry.id, id); reachable.add(id); previous = id
    }
    if (!path.has(b.cursorId)) return null
    branchNodes.set(b.id, path)
    branches.push({ id: b.id, ...(typeof b.name === 'string' ? { name: b.name.trim() } : {}), number: b.number, cursorId: b.cursorId, entries })
  }
  if (!ids.has(value.activeBranchId) || reachable.size !== nodes.size) return null
  const incoming = new Map([...nodes.keys()].map((id) => [id, 0])), children = new Map<string, string[]>()
  for (const n of nodes.values()) {
    const m = n.entry.merge, second = m ? branchNodes.get(m.sourceBranchId)?.get(m.sourceEntryId) : undefined
    // Deleted sources may no longer be reachable; applied merge snapshots remain valid.
    for (const parent of new Set([n.parentId, second])) {
      if (parent === null || parent === undefined) continue
      incoming.set(n.id, incoming.get(n.id)! + 1)
      const list = children.get(parent) ?? []; list.push(n.id); children.set(parent, list)
    }
  }
  const ready = [...incoming].filter(([, count]) => !count).map(([id]) => id)
  let visited = 0
  while (ready.length) {
    const id = ready.pop()!; visited++
    for (const child of children.get(id) ?? []) {
      const count = incoming.get(child)! - 1; incoming.set(child, count)
      if (!count) ready.push(child)
    }
  }
  const maximum = Math.max(...numbers), nextBranchNumber = value.nextBranchNumber ?? maximum + 1
  if (visited !== nodes.size || typeof nextBranchNumber !== 'number' || !Number.isSafeInteger(nextBranchNumber) || nextBranchNumber <= maximum) return null
  return { branches, activeBranchId: value.activeBranchId, nextBranchNumber }
}
