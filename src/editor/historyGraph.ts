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

/** Prefix trie: one row per common step, separate paths after local deletion. */
export function buildHistoryGraph(branches: HistoryBranch[]): HistoryGraphNode[] {
  const nodes: HistoryGraphNode[] = []
  const prefixes = new Map<string, HistoryGraphNode>()
  branches.forEach((branch, lane) => {
    let parentId: string | null = null
    branch.entries.forEach((entry, index) => {
      const key = JSON.stringify([parentId, entry.id])
      let node = prefixes.get(key)
      if (!node) {
        node = { id: String(nodes.length), parentId, entry, lane, branchIds: [], tips: [] }
        nodes.push(node)
        prefixes.set(key, node)
      }
      node.branchIds.push(branch.id)
      if (index === branch.entries.length - 1) node.tips.push(branch.id)
      parentId = node.id
    })
  })
  // DFS puts each branch's continuation next to its fork. Iterative so long
  // photographic sessions don't exhaust the JavaScript call stack.
  const children = new Map<string | null, HistoryGraphNode[]>()
  for (const node of nodes) {
    const group = children.get(node.parentId) ?? []
    group.push(node)
    children.set(node.parentId, group)
  }
  const stack = [...(children.get(null) ?? [])].reverse()
  const ordered: HistoryGraphNode[] = []
  while (stack.length) {
    const node = stack.pop()!
    ordered.push(node)
    stack.push(...[...(children.get(node.id) ?? [])].reverse())
  }
  return ordered
}
