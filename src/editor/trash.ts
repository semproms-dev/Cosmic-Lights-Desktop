import { invoke, isTauri } from '@tauri-apps/api/core'

export interface TrashEntry {
  id: string
  originalPath: string
  originalName: string
  deletedAtUnixMs: number
  rating: number | null
  tags: string[]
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

export function restoreTrashEntry(id: string): Promise<TrashEntry> {
  return invoke<TrashEntry>('restore_photo_from_trash', { id })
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
