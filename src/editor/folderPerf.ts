interface FolderPerfSession {
  id: number
  startedAt: number
  loggedOnce: Set<string>
}

let nextSessionId = 0
let activeSession: FolderPerfSession | null = null

function emit(event: string, details: Record<string, number | string | boolean> = {}): void {
  if (!import.meta.env.DEV || activeSession === null) return
  const elapsedMs = Math.round((performance.now() - activeSession.startedAt) * 10) / 10
  console.info('[folder-perf]', JSON.stringify({
    session: activeSession.id,
    event,
    elapsedMs,
    ...details,
  }))
}

/** Starts a path-free timing trace for the next folder-open attempt. */
export function startFolderPerf(): void {
  if (!import.meta.env.DEV) return
  activeSession = {
    id: ++nextSessionId,
    startedAt: performance.now(),
    loggedOnce: new Set(),
  }
  emit('open-start')
}

export function markFolderPerf(
  event: string,
  details: Record<string, number | string | boolean> = {},
): void {
  emit(event, details)
}

export function markFolderPerfOnce(
  event: string,
  details: Record<string, number | string | boolean> = {},
): void {
  if (!import.meta.env.DEV || activeSession === null || activeSession.loggedOnce.has(event)) return
  activeSession.loggedOnce.add(event)
  emit(event, details)
}
