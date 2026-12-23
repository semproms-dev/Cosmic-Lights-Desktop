import { Channel, invoke, isTauri } from '@tauri-apps/api/core'
import { DEFAULT_TRASH_WORKERS, recordTrashBenchmark, type TrashBatchReport } from './trashBenchmarks'

export interface TrashEntry {
  id: string
  originalPath: string
  originalName: string
  deletedAtUnixMs: number
  rating: number | null
  tags: string[]
  recoveryRequired?: boolean
  storedPath: string
}

export const PHOTO_RESTORED_EVENT = 'cosmiclights:photo-restored'
export const PHOTOS_RESTORED_EVENT = 'cosmiclights:photos-restored'

export async function listTrashEntries(): Promise<TrashEntry[]> {
  if (!isTauri()) return []
  return invoke<TrashEntry[]>('list_trash_entries')
}

export async function countTrashEntries(): Promise<number> {
  if (!isTauri()) return 0
  return invoke<number>('count_trash_entries')
}

export async function restoreTrashEntry(id: string): Promise<TrashEntry> {
  const [result] = await restoreTrashBatch([id])
  if (result?.status === 'succeeded') return result.entry
  throw new Error(result?.message ?? 'The restore batch returned no result')
}

export function permanentlyDeleteTrashEntry(id: string): Promise<void> {
  return invoke<void>('delete_trash_entry', { id })
}

export function emptyTrash(): Promise<void> {
  return invoke<void>('empty_trash')
}

export function notifyPhotoRestored(entry: TrashEntry): void {
  window.dispatchEvent(new CustomEvent<TrashEntry>(PHOTO_RESTORED_EVENT, { detail: entry }))
}

export function notifyPhotosRestored(entries: TrashEntry[]): void {
  if (entries.length > 0) {
    window.dispatchEvent(new CustomEvent<TrashEntry[]>(PHOTOS_RESTORED_EVENT, { detail: entries }))
  }
}

/** Progress counts settled entries, including failures; it does not count bytes. */
export interface TrashProgress {
  completed: number
  total: number
  failed: number
}

/** Limit UI updates while always publishing the initial and final counts. */
export function trashProgressReporter(total: number, onProgress?: (progress: TrashProgress) => void) {
  let lastReportedAt = performance.now()
  onProgress?.({ completed: 0, total, failed: 0 })
  return (completed: number, failed: number) => {
    const now = performance.now()
    if (completed === total || now - lastReportedAt >= 100) {
      lastReportedAt = now
      onProgress?.({ completed, total, failed })
    }
  }
}

export interface MoveTrashItem {
  photoPath: string
  rating: number | null
  tags: string[]
}

export type MoveTrashResult =
  | { status: 'succeeded'; photoPath: string }
  | { status: 'failed' | 'needsRecovery'; photoPath: string; message: string }

export interface TrashBatchProgress {
  completed: number
  total: number
  succeeded: number
  failed: number
  needsRecovery: number
}

export type MoveTrashProgress = TrashBatchProgress

export async function moveTrashBatch(
  folderPath: string,
  items: MoveTrashItem[],
  onProgress?: (progress: TrashProgress) => void,
): Promise<MoveTrashResult[]> {
  onProgress?.({ completed: 0, total: items.length, failed: 0 })
  const channel = new Channel<TrashBatchProgress>()
  let settled = false
  channel.onmessage = (progress) => {
    if (!settled) onProgress?.({
      completed: progress.completed,
      total: progress.total,
      failed: progress.failed + progress.needsRecovery,
    })
  }
  try {
    const started = performance.now()
    const report = await invoke<TrashBatchReport<MoveTrashResult>>('move_photos_to_trash', {
      folderPath,
      items,
      onProgress: channel,
      workers: DEFAULT_TRASH_WORKERS,
    })
    const results = report.results
    recordTrashBenchmark('move', report.metrics, performance.now() - started)
    // The returned result is authoritative, even if the last channel message is delayed.
    onProgress?.({
      completed: results.length,
      total: items.length,
      failed: results.filter((result) => result.status !== 'succeeded').length,
    })
    return results
  } finally {
    settled = true
  }
}

export type RestoreTrashResult =
  | { status: 'succeeded'; id: string; entry: TrashEntry }
  | { status: 'failed'; id: string; message: string }
  | { status: 'needsRecovery'; id: string; message: string; restoredEntry: TrashEntry | null }

export async function restoreTrashBatch(
  entryIds: string[] | null,
  onProgress?: (progress: TrashProgress) => void,
): Promise<RestoreTrashResult[]> {
  onProgress?.({ completed: 0, total: entryIds?.length ?? 0, failed: 0 })
  const channel = new Channel<TrashBatchProgress>()
  let settled = false
  channel.onmessage = (progress) => {
    if (!settled) onProgress?.({
      completed: progress.completed,
      total: progress.total,
      failed: progress.failed + progress.needsRecovery,
    })
  }
  try {
    const started = performance.now()
    const report = await invoke<TrashBatchReport<RestoreTrashResult>>('restore_photos_from_trash', {
      entryIds, onProgress: channel, workers: DEFAULT_TRASH_WORKERS,
    })
    const results = report.results
    recordTrashBenchmark('restore', report.metrics, performance.now() - started)
    onProgress?.({
      completed: results.length,
      total: entryIds?.length ?? results.length,
      failed: results.filter((result) => result.status !== 'succeeded').length,
    })
    return results
  } finally {
    settled = true
  }
}

/** Tauri command errors can arrive as strings rather than Error objects. */
export function trashErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  if (error !== null && typeof error === 'object' && 'message' in error) return String(error.message)
  return String(error)
}
