import type { TrashBatchMetrics } from '../src/editor/trashBenchmarks'

export const testMetrics: TrashBatchMetrics = {
  workersRequested: 2, workersUsed: 2, totalItems: 2, succeeded: 1, failed: 1, needsRecovery: 0,
  elapsedMs: 1000, lockWaitMs: 5, preparationMs: 10, processingMs: 980,
  copyMs: 1200, syncMs: 300, copiedBytes: 40_000_000, copyCalls: 2, syncCalls: 2,
  copyErrors: 0, syncErrors: 0, renameMs: 0, renameCalls: 2, renamedFiles: 0, crossDeviceFallbacks: 2,
}
