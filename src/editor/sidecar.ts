import { isTauri } from '@tauri-apps/api/core'
import { exists, readTextFile, remove, rename, writeTextFile } from '@tauri-apps/plugin-fs'
import { logger } from '../logger'
import type { Curves } from './curves'
import type { CropRegion } from './image'
import type { Mask } from './masks'
import type { Orientation } from './rotation'
import type { Geometry } from './geometry'
import type { CropOrientation } from './editorReducer'
import { IDENTITY_GEOMETRY } from './geometry'
import { restoreHistory, type HistoryArchive, type RestoredHistory } from './historyPersistence'
import { isEditSnapshot, isRecord } from './snapshotValidation'
import { createId } from './createId'

export const SIDECAR_VERSION = 2

/** Serializable edit state persisted next to the source photo. */
export interface EditSnapshot {
  adjustments: Record<string, number>
  curves: Curves
  cropRegion: CropRegion | null
  cropRatio: string
  cropOrientation: CropOrientation
  masks: Mask[]
  orientation: Orientation
  geometry: Geometry
}

export interface CosmicLightsSidecar {
  version: number
  app: 'CosmicLights'
  savedAt: string
  snapshot: EditSnapshot
  history?: HistoryArchive
}

/** Ignore a damaged crop instead of passing out-of-frame coordinates to WebGL. */
export function usableSnapshot(snapshot: EditSnapshot, width: number, height: number): EditSnapshot {
  const crop = snapshot.cropRegion
  if (crop === null) return snapshot
  const valid = [crop.x, crop.y, crop.width, crop.height].every(Number.isFinite)
    && crop.x >= 0 && crop.y >= 0 && crop.width > 0 && crop.height > 0
    && crop.x + crop.width <= width + 1 && crop.y + crop.height <= height + 1
  return valid ? snapshot : { ...snapshot, cropRegion: null }
}

export function sidecarPathFor(photoPath: string): string {
  return `${photoPath}.cosmiclights`
}

export interface SidecarDocument {
  snapshot: EditSnapshot
  history: RestoredHistory | null
}

export async function readSidecarDocument(photoPath: string, includeHistory = true): Promise<SidecarDocument | null> {
  if (!isTauri()) return null
  const path = sidecarPathFor(photoPath)
  try {
    if (!(await exists(path))) return null
    const parsed: unknown = JSON.parse(await readTextFile(path))
    if (!isRecord(parsed) || parsed.app !== 'CosmicLights'
      || (parsed.version !== 1 && parsed.version !== SIDECAR_VERSION) || !isRecord(parsed.snapshot)) return null
    // Older masks/geometry may predate newer controls.
    const raw = parsed.snapshot
    const snapshot = {
      ...raw,
      geometry: isRecord(raw.geometry) ? { ...IDENTITY_GEOMETRY, ...raw.geometry } : raw.geometry,
      masks: Array.isArray(raw.masks) ? raw.masks.map((mask: unknown) =>
        isRecord(mask) ? { radial: null, prompt: null, ...mask } : mask) : raw.masks,
    }
    if (!isEditSnapshot(snapshot)) return null
    const history = includeHistory && parsed.version === SIDECAR_VERSION ? restoreHistory(parsed.history) : null
    // A corrupt graph must not make an otherwise valid current edit unusable.
    if (includeHistory && parsed.history !== undefined && history === null) logger.warn(`Invalid history in sidecar for ${photoPath}`)
    return { snapshot, history }
  } catch (error) {
    logger.warn(`Could not read sidecar for ${photoPath}: ${String(error)}`)
    return null
  }
}

/** Snapshot-only API retained for the filmstrip/clipboard and older callers. */
export async function readSidecar(photoPath: string): Promise<EditSnapshot | null> {
  return (await readSidecarDocument(photoPath, false))?.snapshot ?? null
}

// Serialize mutations per file, including deletes. A slow autosave may never
// replace a newer flush; separate photos can still save concurrently.
const mutations = new Map<string, Promise<unknown>>()
function enqueue<T>(path: string, operation: () => Promise<T>): Promise<T> {
  const pending = (mutations.get(path) ?? Promise.resolve()).catch(() => undefined).then(operation)
  mutations.set(path, pending)
  void pending.finally(() => {
    if (mutations.get(path) === pending) mutations.delete(path)
  }).catch(() => undefined)
  return pending
}

/**
 * Removes an empty sidecar. Callers must retain it when a default active edit
 * still has undo history or other variants. A missing file is a normal outcome.
 */
export async function deleteSidecar(photoPath: string): Promise<boolean> {
  if (!isTauri()) return false
  const path = sidecarPathFor(photoPath)
  return enqueue(path, async () => {
    try {
      if (await exists(path)) await remove(path)
      return true
    } catch (error) {
      logger.warn(`Could not delete sidecar for ${photoPath}: ${String(error)}`)
      return false
    }
  })
}

/** Replace via a temporary sibling so an interrupted write leaves the old file intact. */
export async function writeSidecar(photoPath: string, snapshot: EditSnapshot, history?: HistoryArchive): Promise<boolean> {
  if (!isTauri()) return false
  const path = sidecarPathFor(photoPath)
  const payload: CosmicLightsSidecar = {
    version: SIDECAR_VERSION,
    app: 'CosmicLights',
    savedAt: new Date().toISOString(),
    snapshot,
    ...(history ? { history } : {}),
  }
  // Capture now, before another operation can change the caller's references.
  const serialized = JSON.stringify(payload)
  return enqueue(path, async () => {
    const temporary = `${path}.${createId()}.tmp`
    try {
      await writeTextFile(temporary, serialized)
      await rename(temporary, path)
      return true
    } catch (error) {
      logger.warn(`Could not write sidecar for ${photoPath}: ${String(error)}`)
      try { if (await exists(temporary)) await remove(temporary) } catch { /* best effort cleanup */ }
      return false
    }
  })
}
