export const DEFAULT_TRASH_WORKERS = 4
export type TrashWorkers = 1 | 2 | 4 | 8

export interface TrashBatchMetrics {
  workersRequested: TrashWorkers
  workersUsed: number
  totalItems: number
  succeeded: number
  failed: number
  needsRecovery: number
  elapsedMs: number
  lockWaitMs: number
  preparationMs: number
  processingMs: number
  copyMs: number
  syncMs: number
  copiedBytes: number
  copyCalls: number
  syncCalls: number
  copyErrors: number
  syncErrors: number
  renameMs: number
  renameCalls: number
  renamedFiles: number
  crossDeviceFallbacks: number
}

export interface TrashBenchmark {
  id: number
  recordedAt: string
  operation: 'move' | 'restore'
  invokeMs: number
  metrics: TrashBatchMetrics
}

export interface TrashBatchReport<R> {
  results: R[]
  metrics: TrashBatchMetrics
}

let runs: readonly TrashBenchmark[] = []
let nextId = 0
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

export function subscribeTrashBenchmarks(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getTrashBenchmarks(): readonly TrashBenchmark[] { return runs }

export function recordTrashBenchmark(operation: TrashBenchmark['operation'], metrics: TrashBatchMetrics, invokeMs: number): void {
  runs = [...runs, { id: ++nextId, recordedAt: new Date().toISOString(), operation, invokeMs, metrics }].slice(-64)
  notify()
}

export function clearTrashBenchmarks(): void {
  runs = []
  notify()
}

/** Fixed, numeric fields and controlled strings only: no user file names. */
export function trashBenchmarksCsv(): string {
  const fields: (keyof TrashBatchMetrics)[] = [
    'workersRequested', 'workersUsed', 'totalItems', 'succeeded', 'failed', 'needsRecovery',
    'elapsedMs', 'lockWaitMs', 'preparationMs', 'processingMs', 'copyMs', 'syncMs',
    'copiedBytes', 'copyCalls', 'syncCalls', 'copyErrors', 'syncErrors',
    'renameMs', 'renameCalls', 'renamedFiles', 'crossDeviceFallbacks',
  ]
  return [
    ['recordedAt', 'operation', 'invokeMs', ...fields].join(','),
    ...runs.map((run) => [run.recordedAt, run.operation, run.invokeMs, ...fields.map((field) => run.metrics[field])].join(',')),
  ].join('\n')
}
