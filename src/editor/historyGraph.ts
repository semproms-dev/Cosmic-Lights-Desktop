import type { HistoryBranch } from './editorHistory'
import type { HistoryEntry } from './historyDiff'
export interface HistoryGraphNode {
  id: string
  parentId: string | null
  entry: HistoryEntry
  lane: number
  branchIds: string[]
  tips: string[]
}
/** Prefix trie: share unchanged paths, keep reconnections after local deletes separate. */
export function buildHistoryGraph(branches: HistoryBranch[]): HistoryGraphNode[] {
  const nodes: HistoryGraphNode[] = [], prefixes = new Map<string, HistoryGraphNode>()
  branches.forEach((branch, lane) => {
    let parentId: string | null = null
    branch.entries.forEach((entry, index) => {
      const key = JSON.stringify([parentId, entry.id])
      let node = prefixes.get(key)
      if (!node) {
        node = { id: String(nodes.length), parentId, entry, lane, branchIds: [], tips: [] }
        nodes.push(node); prefixes.set(key, node)
      }
      node.branchIds.push(branch.id)
      if (index === branch.entries.length - 1) node.tips.push(branch.id)
      parentId = node.id
    })
  })
  const children = new Map<string | null, HistoryGraphNode[]>()
  for (const node of nodes) {
    const list = children.get(node.parentId) ?? []
    list.push(node); children.set(node.parentId, list)
  }
  const pending = [...(children.get(null) ?? [])].reverse(), result: HistoryGraphNode[] = []
  while (pending.length) {
    const node = pending.pop()!
    result.push(node); pending.push(...[...(children.get(node.id) ?? [])].reverse())
  }
  return result
}
