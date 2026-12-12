import { isTauri } from '@tauri-apps/api/core'
import { exists, readTextFile, remove, writeTextFile } from '@tauri-apps/plugin-fs'
import { logger } from '../logger'
import type { Curves } from './curves'
import type { CropRegion } from './image'
import type { Mask } from './masks'
import type { Orientation } from './rotation'
import type { Geometry } from './geometry'
import type { CropOrientation } from './editorReducer'

export const SIDECAR_VERSION = 1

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isEditSnapshot(value: unknown): value is EditSnapshot {
  if (!isRecord(value)) return false
  return (
    isRecord(value.adjustments) &&
    isRecord(value.curves) &&
    (value.cropRegion === null || isRecord(value.cropRegion)) &&
    typeof value.cropRatio === 'string' &&
    (value.cropOrientation === 'portrait' || value.cropOrientation === 'landscape') &&
    Array.isArray(value.masks) &&
    isRecord(value.orientation) &&
    isRecord(value.geometry)
  )
}

export async function readSidecar(photoPath: string): Promise<EditSnapshot | null> {
  if (!isTauri()) return null
  const path = sidecarPathFor(photoPath)
  try {
    if (!(await exists(path))) return null
    const raw = await readTextFile(path)
    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return null
    if (parsed.app !== 'CosmicLights' || typeof parsed.version !== 'number') return null
    if (!isEditSnapshot(parsed.snapshot)) return null
    return parsed.snapshot
  } catch (error) {
    logger.warn(`Could not read sidecar for ${photoPath}: ${String(error)}`)
    return null
  }
}

/**
 * Removes the sidecar when a photo goes back to its default settings.
 *
 * This is what makes "edited" a live state instead of "was edited once":
 * the file on disk is the single source of truth the filmstrip reads. A missing
 * file is a normal outcome, so it is never reported as an error.
 */
export async function deleteSidecar(photoPath: string): Promise<void> {
  if (!isTauri()) return
  const path = sidecarPathFor(photoPath)
  try {
    if (await exists(path)) await remove(path)
  } catch (error) {
    logger.warn(`Could not delete sidecar for ${photoPath}: ${String(error)}`)
  }
}

export async function writeSidecar(photoPath: string, snapshot: EditSnapshot): Promise<void> {
  if (!isTauri()) return
  const path = sidecarPathFor(photoPath)
  const payload: CosmicLightsSidecar = {
    version: SIDECAR_VERSION,
    app: 'CosmicLights',
    savedAt: new Date().toISOString(),
    snapshot,
  }
  try {
    await writeTextFile(path, JSON.stringify(payload))
  } catch (error) {
    logger.warn(`Could not write sidecar for ${photoPath}: ${String(error)}`)
  }
}
