import type { HistoryBranch, HistoryState } from './editorHistory'
import type { HistoryChange, HistoryEntry } from './historyDiff'
import { buildHistoryGraph } from './historyGraph'
import { isEditSnapshot, isRecord } from './snapshotValidation'

export interface HistoryArchive {
  nodes: { id: string; parentId: string | null; entry: HistoryEntry }[]
  branches: { id: string; name?: string; number: number; nodeIds: string[]; cursorId: string }[]
  activeBranchId: string
  nextBranchNumber?: number
}
export interface RestoredHistory {
  branches: HistoryBranch[]
  activeBranchId: string
  nextBranchNumber?: number
}

/** Store each shared prefix snapshot once, with explicit parent connections. */
export function archiveHistory(state: HistoryState): HistoryArchive {
  const graph = buildHistoryGraph(state.branches)
  const paths = new Map(state.branches.map((branch) => [branch.id, [] as string[]]))
  for (const node of graph) for (const id of node.branchIds) paths.get(id)!.push(node.id)
  return {
    nodes: graph.map(({ id, parentId, entry }) => ({ id, parentId, entry })),
    branches: state.branches.map(({ id, name, number, cursorId }) => ({ id, ...(name ? { name } : {}), number, cursorId, nodeIds: paths.get(id)! })),
    activeBranchId: state.activeBranchId,
    nextBranchNumber: state.nextBranchNumber,
  }
}

const kinds = ['merge', 'image', 'adjustment', 'curve', 'crop', 'mask', 'orientation', 'geometry', 'preset', 'reset']
function isChange(value: unknown): value is HistoryChange {
  return isRecord(value) && kinds.includes(String(value.kind)) && typeof value.labelKey === 'string'
    && (value.subjectKey === undefined || typeof value.subjectKey === 'string')
    && (value.controlKey === undefined || typeof value.controlKey === 'string')
    && (value.labelParams === undefined || (isRecord(value.labelParams)
      && Object.values(value.labelParams).every((v) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))))
}
function isEntry(value: unknown): value is HistoryEntry {
  if (!isRecord(value) || !isRecord(value.snapshot)) return false
  const merge = value.merge
  return typeof value.id === 'string' && value.id.length > 0
    && typeof value.timestamp === 'number' && Number.isFinite(value.timestamp)
    && ((value.kind === 'merge') === (merge !== undefined))
    && (merge === undefined || (isRecord(merge)
      && ['sourceBranchId', 'sourceEntryId', 'baseEntryId'].every((key) => typeof merge[key] === 'string')
      && merge.sourceEntryId !== value.id))
    && isChange(value) && Array.isArray(value.changes) && value.changes.every(isChange)
    && isEditSnapshot({ ...value.snapshot, adjustments: value.snapshot.adjustements })
}

/** Reject dangling references, cycles, duplicate ids/cursors and malformed edits. */
export function restoreHistory(value: unknown): RestoredHistory | null {
  if (!isRecord(value) || !Array.isArray(value.nodes) || !Array.isArray(value.branches)
    || typeof value.activeBranchId !== 'string' || !value.branches.length || !value.nodes.length) return null
  const nodes = new Map<string, HistoryArchive['nodes'][number]>()
  for (const node of value.nodes) {
    if (!isRecord(node) || typeof node.id !== 'string' || nodes.has(node.id)
      || (node.parentId !== null && typeof node.parentId !== 'string') || !isEntry(node.entry)) return null
    nodes.set(node.id, { id: node.id, parentId: node.parentId, entry: node.entry })
  }
  if ([...nodes.values()].filter((node) => node.parentId === null).length !== 1) return null
  const branchNodes = new Map<string, Map<string, string>>()
  const branches: HistoryBranch[] = []
  const ids = new Set<string>()
  const numbers = new Set<number>()
  const reachable = new Set<string>()
  for (const branch of value.branches) {
    if (!isRecord(branch) || typeof branch.id !== 'string' || ids.has(branch.id)
      || (branch.name !== undefined && (typeof branch.name !== 'string' || !branch.name.trim() || branch.name.length > 80))
      || typeof branch.number !== 'number' || !Number.isSafeInteger(branch.number) || branch.number < 1
      || numbers.has(branch.number) || typeof branch.cursorId !== 'string'
      || !Array.isArray(branch.nodeIds) || !branch.nodeIds.length) return null
    ids.add(branch.id)
    numbers.add(branch.number)
    const path = new Map<string, string>()
    const entries: HistoryEntry[] = []
    const entryIds = new Set<string>()
    let parentId: string | null = null
    for (const id of branch.nodeIds) {
      if (typeof id !== 'string') return null
      const node = nodes.get(id)
      if (!node || node.parentId !== parentId || entryIds.has(node.entry.id)) return null
      path.set(node.entry.id, id)
      entries.push(node.entry)
      entryIds.add(node.entry.id)
      reachable.add(id)
      parentId = id
    }
    if (!entryIds.has(branch.cursorId)) return null
    branchNodes.set(branch.id, path)
    branches.push({ id: branch.id, ...(typeof branch.name === 'string' ? { name: branch.name.trim() } : {}), number: branch.number, cursorId: branch.cursorId, entries })
  }
  if (!ids.has(value.activeBranchId) || reachable.size !== nodes.size) return null
  // Merge links add a second parent. Deleted source steps may no longer be
  // reachable, but links still present must form an acyclic graph.
  const incoming = new Map([...nodes.keys()].map((id) => [id, 0]))
  const children = new Map<string, string[]>()
  for (const node of nodes.values()) {
    const merge = node.entry.merge
    const second = merge ? branchNodes.get(merge.sourceBranchId)?.get(merge.sourceEntryId) : undefined
    for (const parent of new Set([node.parentId, second])) {
      if (parent === null || parent === undefined) continue
      incoming.set(node.id, incoming.get(node.id)! + 1)
      const list = children.get(parent) ?? []
      list.push(node.id)
      children.set(parent, list)
    }
  }
  const ready = [...incoming].filter(([, count]) => count === 0).map(([id]) => id)
  let visited = 0
  while (ready.length) {
    const id = ready.pop()!
    visited++
    for (const child of children.get(id) ?? []) {
      const count = incoming.get(child)! - 1
      incoming.set(child, count)
      if (count === 0) ready.push(child)
    }
  }
  if (visited !== nodes.size) return null
  const maximum = Math.max(...numbers)
  const nextBranchNumber = value.nextBranchNumber ?? maximum + 1
  if (typeof nextBranchNumber !== 'number' || !Number.isSafeInteger(nextBranchNumber) || nextBranchNumber <= maximum) return null
  return { branches, activeBranchId: value.activeBranchId, nextBranchNumber }
}
