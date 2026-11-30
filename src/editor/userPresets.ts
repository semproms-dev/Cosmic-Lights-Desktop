import { useCallback, useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { appDataDir, join } from '@tauri-apps/api/path'
import {
  exists,
  mkdir,
  readDir,
  readTextFile,
  remove,
  writeTextFile,
} from '@tauri-apps/plugin-fs'
import { CHANNELS, buildDefaultCurves, type ChannelId, type CurvePoint, type Curves } from './curves'
import { createId } from './createId'
import { buildInitialAdjustments } from './editorReducer'
import type { Preset } from './presets'
import { logger } from '../logger'

/**
 * Presets escritos por el usuario. En Tauri viven en una carpeta `presets/`
 * dentro del directorio de datos de la app —no junto al ejecutable, que suele
 * ser de solo lectura y se reemplaza al actualizar—, con un JSON legible por
 * receta. Fuera de Tauri se mantiene `localStorage` para que el navegador siga
 * funcionando.
 */
const PRESETS_DIR = 'presets'
const LEGACY_STORAGE_KEY = 'cosmiclights.userPresets'
const FORMAT_VERSION = 1
const FILE_APP = 'CosmicLights'

interface PresetFile {
  version: number
  app: 'CosmicLights'
  savedAt: string
  preset: Preset
}

interface LegacyStore {
  version: number
  presets: Preset[]
}

export interface DevelopChanges {
  adjustments: Record<string, number>
  curves: Partial<Curves>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isCurvePoint(value: unknown): value is CurvePoint {
  return isRecord(value)
    && typeof value.x === 'number' && Number.isFinite(value.x)
    && typeof value.y === 'number' && Number.isFinite(value.y)
}

/** Copia los puntos para que editar una curva en el lienzo no toque lo guardado. */
function cloneCurves(curves: Partial<Curves> | undefined): Partial<Curves> | undefined {
  if (curves === undefined) return undefined
  return Object.fromEntries(
    Object.entries(curves).map(([channel, points]) => [
      channel,
      points.map((point) => ({ x: point.x, y: point.y })),
    ]),
  ) as Partial<Curves>
}

function clonePreset(preset: Preset): Preset {
  return {
    ...preset,
    adjustments: { ...preset.adjustments },
    curves: cloneCurves(preset.curves),
  }
}

function isStoredPreset(value: unknown): value is Preset {
  if (!isRecord(value)) return false
  if (typeof value.id !== 'string' || value.id === '') return false
  if (typeof value.name !== 'string' || value.name.trim() === '') return false
  if (value.kind !== 'user') return false
  if (!isRecord(value.adjustments)) return false
  if (!Object.values(value.adjustments).every(
    (number) => typeof number === 'number' && Number.isFinite(number),
  )) return false

  if (value.curves !== undefined) {
    if (!isRecord(value.curves)) return false
    for (const [channel, points] of Object.entries(value.curves)) {
      if (!CHANNELS.includes(channel as ChannelId)) return false
      if (!Array.isArray(points) || !points.every(isCurvePoint)) return false
    }
  }
  return true
}

/** Descarta duplicados por id y ordena por nombre para que el panel sea estable. */
function sanitizePresets(candidates: unknown[]): Preset[] {
  const seen = new Set<string>()
  const presets: Preset[] = []
  for (const candidate of candidates) {
    if (!isStoredPreset(candidate) || seen.has(candidate.id)) {
      logger.warn('Ignoring an invalid stored user preset')
      continue
    }
    seen.add(candidate.id)
    presets.push(clonePreset(candidate))
  }
  return presets.sort((a, b) => a.name.localeCompare(b.name))
}

// ── Persistencia anterior en localStorage: se lee para migrar y se usa como
//    fallback en el navegador, pero Tauri ya no escribe ahí. ──

function readLegacyPresets(): Preset[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(LEGACY_STORAGE_KEY) ?? 'null')
    if (stored === null) return []
    if (!isRecord(stored) || stored.version !== FORMAT_VERSION || !Array.isArray(stored.presets)) {
      logger.warn('Ignoring legacy user presets with an unknown format')
      return []
    }
    return sanitizePresets(stored.presets)
  } catch (error) {
    logger.warn(`Could not read legacy user presets: ${String(error)}`)
    return []
  }
}

function writeLegacyPresets(presets: Preset[]): void {
  try {
    const payload: LegacyStore = { version: FORMAT_VERSION, presets }
    localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(payload))
  } catch (error) {
    logger.warn(`Could not save user presets to localStorage: ${String(error)}`)
  }
}

function clearLegacyPresets(): void {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Nada que hacer: el catálogo nuevo ya está en disco.
  }
}

// ── Persistencia en ficheros ──

async function presetsDirectory(): Promise<string | null> {
  if (!isTauri()) return null
  try {
    return await join(await appDataDir(), PRESETS_DIR)
  } catch (error) {
    logger.warn(`Could not resolve the presets directory: ${String(error)}`)
    return null
  }
}

/** El id lleva el prefijo `user:`; el nombre de fichero no puede llevar `:`. */
function presetFileName(preset: Preset): string {
  const raw = preset.id.startsWith('user:') ? preset.id.slice(5) : preset.id
  return `${raw.replace(/[^A-Za-z0-9_-]/g, '_')}.json`
}

async function writePresetFile(dir: string, preset: Preset): Promise<void> {
  const payload: PresetFile = {
    version: FORMAT_VERSION,
    app: FILE_APP,
    savedAt: new Date().toISOString(),
    preset,
  }
  await writeTextFile(
    await join(dir, presetFileName(preset)),
    JSON.stringify(payload, null, 2),
  )
}

async function readPresetFile(dir: string, name: string): Promise<Preset | null> {
  try {
    const parsed: unknown = JSON.parse(await readTextFile(await join(dir, name)))
    if (!isRecord(parsed)
      || parsed.version !== FORMAT_VERSION
      || parsed.app !== FILE_APP
      || !isStoredPreset(parsed.preset)) {
      logger.warn(`Ignoring invalid user preset file ${name}`)
      return null
    }
    return clonePreset(parsed.preset)
  } catch (error) {
    logger.warn(`Could not read user preset file ${name}: ${String(error)}`)
    return null
  }
}

/**
 * Carga el catálogo. Si la carpeta aún no existe pero hay presets del antiguo
 * `localStorage`, los migra una vez y borra la copia antigua.
 */
export async function loadUserPresets(): Promise<Preset[]> {
  const dir = await presetsDirectory()
  if (dir === null) return readLegacyPresets()

  try {
    if (!(await exists(dir))) {
      const legacy = readLegacyPresets()
      if (legacy.length > 0) {
        await mkdir(dir, { recursive: true })
        await Promise.all(legacy.map((preset) => writePresetFile(dir, preset)))
        clearLegacyPresets()
      }
      return legacy
    }

    const entries = await readDir(dir)
    const presets: Preset[] = []
    for (const entry of entries) {
      if (entry.isDirectory || !entry.name.endsWith('.json')) continue
      const preset = await readPresetFile(dir, entry.name)
      if (preset !== null) presets.push(preset)
    }
    return sanitizePresets(presets)
  } catch (error) {
    logger.warn(`Could not load user presets from ${dir}: ${String(error)}`)
    return readLegacyPresets()
  }
}

/**
 * Escribe el catálogo completo y borra los ficheros que ya no tienen preset.
 * Primero escribe y después borra: si una escritura falla, no se pierde el
 * original que se iba a sustituir.
 */
async function writeUserPresets(presets: Preset[]): Promise<void> {
  const dir = await presetsDirectory()
  if (dir === null) {
    writeLegacyPresets(presets)
    return
  }

  try {
    if (!(await exists(dir))) await mkdir(dir, { recursive: true })
    const expected = new Set(presets.map(presetFileName))
    const entries = await readDir(dir)
    const stalePaths = await Promise.all(
      entries
        .filter((entry) => entry.isFile && entry.name.endsWith('.json') && !expected.has(entry.name))
        .map((entry) => join(dir, entry.name)),
    )

    await Promise.all(presets.map((preset) => writePresetFile(dir, preset)))
    await Promise.all(stalePaths.map((path) => remove(path)))
  } catch (error) {
    logger.warn(`Could not save user presets to ${dir}: ${String(error)}`)
  }
}

// Dos cambios rápidos (guardar y borrar, por ejemplo) no deben solaparse: el
// segundo debe ganar siempre. La cola serializa las escrituras en el orden en
// que React publicó los estados.
let pendingSync: Promise<void> = Promise.resolve()

export function syncUserPresets(presets: Preset[]): Promise<void> {
  const snapshot = presets.map(clonePreset)
  pendingSync = pendingSync.then(() => writeUserPresets(snapshot))
  return pendingSync
}

// ── Captura del revelado actual ──

/**
 * Extrae del revelado actual solo lo que se aparta de los valores por defecto.
 *
 * Guardar todo el mapa de sliders haría que un preset creado hoy cambiara de
 * aspecto mañana si se ajusta un default; guardar solo las diferencias mantiene
 * la receta portable y coincide con lo que `APPLY_PRESET` restaura.
 *
 * Las curvas se comparan con la identidad y se copian punto por punto: el store
 * las muta al arrastrarlas.
 */
export function developChanges(
  adjustments: Record<string, number>,
  curves: Curves,
): DevelopChanges {
  const defaults = buildInitialAdjustments()
  const changedAdjustments: Record<string, number> = {}
  for (const [key, value] of Object.entries(adjustments)) {
    if (!Number.isFinite(value)) continue
    // Claves que no son sliders (p. ej. flags de render) no forman parte de la
    // receta: `APPLY_PRESET` no las restaura y guardarlas sería ruido.
    if (!(key in defaults) || value === defaults[key]) continue
    changedAdjustments[key] = value
  }

  const neutral = buildDefaultCurves()
  const changedCurves: Partial<Curves> = {}
  for (const channel of CHANNELS) {
    const points = curves[channel]
    const identity = neutral[channel]
    if (!Array.isArray(points)) continue
    const altered = points.length !== identity.length
      || points.some((point, index) =>
        point.x !== identity[index].x || point.y !== identity[index].y)
    if (altered) {
      changedCurves[channel] = points.map((point) => ({ x: point.x, y: point.y }))
    }
  }

  return { adjustments: changedAdjustments, curves: changedCurves }
}

/** Crea un preset de usuario con el revelado actual y un id que no colisiona. */
export function presetFromDevelop(
  name: string,
  adjustments: Record<string, number>,
  curves: Curves,
): Preset {
  const changes = developChanges(adjustments, curves)
  return {
    id: `user:${createId()}`,
    name: name.trim(),
    kind: 'user',
    adjustments: changes.adjustments,
    ...(Object.keys(changes.curves).length > 0 ? { curves: changes.curves } : {}),
  }
}

export interface UserPresetsApi {
  /** `false` hasta que se ha leído el catálogo de disco. */
  ready: boolean
  presets: Preset[]
  addPreset: (preset: Preset) => void
  renamePreset: (id: string, name: string) => void
  deletePreset: (id: string) => void
}

/** Catálogo del usuario sincronizado con su carpeta de presets. */
export function useUserPresets(): UserPresetsApi {
  const [presets, setPresets] = useState<Preset[]>([])
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    void loadUserPresets().then((loaded) => {
      if (cancelled) return
      setPresets(loaded)
      setReady(true)
    })
    return () => { cancelled = true }
  }, [])

  // No sincronizar antes de la carga: sobrescribiría el disco con un catálogo
  // vacío si el usuario guarda un preset en los primeros milisegundos.
  useEffect(() => {
    if (!ready) return
    void syncUserPresets(presets)
  }, [presets, ready])

  const addPreset = useCallback((preset: Preset) => {
    setPresets((current) => sanitizePresets([...current, preset]))
  }, [])

  const renamePreset = useCallback((id: string, name: string) => {
    const trimmed = name.trim()
    if (trimmed === '') return
    setPresets((current) => sanitizePresets(current.map((preset) =>
      preset.id === id ? { ...preset, name: trimmed } : preset)))
  }, [])

  const deletePreset = useCallback((id: string) => {
    setPresets((current) => current.filter((preset) => preset.id !== id))
  }, [])

  return { ready, presets, addPreset, renamePreset, deletePreset }
}
