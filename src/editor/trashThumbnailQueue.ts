import type { TrashEntry } from './trash'

const MAX_IN_FLIGHT = 4
const CACHE_SIZE = 128
/** Keeps active requests across window changes, discards stale queued work. */
export class TrashThumbnailQueue {
  private cache = new Map<string, string | null>()
  private active = new Set<string>()
  private visible = new Set<string>()
  private pending: TrashEntry[] = []
  private enabled = false
  private version = 0
  private listeners = new Set<() => void>()

  constructor(private load: (entry: TrashEntry) => Promise<string | null>) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  snapshot = () => this.version
  read = (path: string) => this.cache.get(path)

  setVisible(entries: readonly TrashEntry[], enabled: boolean) {
    this.enabled = enabled
    this.visible = new Set(enabled ? entries.map((entry) => entry.storedPath) : [])
    this.pending = enabled ? entries.filter((entry) =>
      !entry.recoveryRequired && !this.cache.has(entry.storedPath) && !this.active.has(entry.storedPath),
    ) : []
    this.prune()
    this.pump()
  }

  reset() {
    this.setVisible([], false)
    this.cache.clear()
  }

  private prune() {
    for (const path of this.cache.keys()) {
      if (this.cache.size <= Math.max(CACHE_SIZE, this.visible.size)) break
      if (!this.visible.has(path)) this.cache.delete(path)
    }
  }

  private pump() {
    while (this.enabled && this.active.size < MAX_IN_FLIGHT && this.pending.length > 0) {
      const entry = this.pending.shift()!
      this.active.add(entry.storedPath)
      // Promise.resolve also handles synchronous decoder failures.
      void Promise.resolve().then(() => this.load(entry)).catch(() => null).then((url) => {
        this.active.delete(entry.storedPath)
        this.cache.set(entry.storedPath, url)
        this.prune()
        if (this.visible.has(entry.storedPath)) {
          this.version++
          this.listeners.forEach((listener) => listener())
        }
        this.pump()
      })
    }
  }
}
