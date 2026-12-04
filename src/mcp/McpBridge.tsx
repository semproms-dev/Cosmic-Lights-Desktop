import { useEffect, useRef } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import packageJson from '../../package.json'
import { logger } from '../logger'
import { CHANNELS, type ChannelId } from '../editor/curves'
import { validateCurvePoints } from './validation'
import type { TFunction } from 'i18next'
import type { PhotoLibrary } from '../editor/usePhotoLibrary'
import type { UserPresetsApi } from '../editor/userPresets'
import { formatHistoryChange } from '../editor/historyLabels'
import i18n from '../i18n'
import { useEditor, type EditorState } from '../editor/editorContext'
import { BUILTIN_PRESETS, type Preset } from '../editor/presets'
import { exportDimensions } from '../editor/export'
import type { ExportFormat } from '../editor/exportFormats'
import { renderExportBlob } from '../editor/renderExport'
import type { Geometry } from '../editor/geometry'
import type { MaskType, ObjectPrompt } from '../editor/masks'
import {
  countTrashEntries,
  emptyTrash,
  listTrashEntries,
  notifyPhotoRestored,
  permanentlyDeleteTrashEntry,
  restoreTrashEntry,
} from '../editor/trash'

/** Must match the event name in `src-tauri/src/mcp_bridge.rs`. */
const REQUEST_EVENT = 'cosmiclights:mcp-request'
const MASK_TYPES: readonly MaskType[] = [
  'brush', 'subject', 'background', 'sky', 'linear', 'radial', 'object',
]

type Params = Record<string, unknown>
type BridgeResult = { ok: boolean; value: unknown; error: string | null }

interface BridgeContext {
  editor: EditorState
  photos: PhotoLibrary
  presets: UserPresetsApi
}

export interface McpBridgeProps {
  photos: PhotoLibrary
  presets: UserPresetsApi
}

function str(params: Params, key: string): string {
  const value = params[key]
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`'${key}' must be a non-empty string`)
  }
  return value
}

function num(params: Params, key: string): number {
  const value = params[key]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`'${key}' must be a finite number`)
  }
  return value
}

function confirmWrite(params: Params): void {
  if (params.confirm !== true) {
    throw new Error('destructive operation: pass confirm: true to proceed')
  }
}

function isObject(value: unknown): value is Params {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function finiteRecord(value: unknown, name: string): Record<string, number> {
  if (!isObject(value)) throw new Error(`'${name}' must be an object`)
  const result: Record<string, number> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'number' || !Number.isFinite(item)) {
      throw new Error(`'${name}.${key}' must be a finite number`)
    }
    result[key] = item
  }
  return result
}

/** Synchronous editor calls must be followed by `commit()` to create an undo step. */
function commitIfRequested(params: Params, editor: EditorState): void {
  if (params.commit !== false) editor.commit()
}

function parsePrompt(value: unknown): ObjectPrompt {
  if (!isObject(value) || !Array.isArray(value.points)) {
    throw new Error("'prompt' must have a points array")
  }
  const points = value.points.map((point, index) => {
    if (!isObject(point)) throw new Error(`prompt.points[${index}] must be an object`)
    const x = num(point, 'x')
    const y = num(point, 'y')
    const label = num(point, 'label')
    if (x < 0 || x > 1 || y < 0 || y > 1) {
      throw new Error(`prompt.points[${index}] must be in normalised [0,1] coordinates`)
    }
    if (label !== 0 && label !== 1) throw new Error('point label must be 0 or 1')
    return { x, y, label: label as 0 | 1 }
  })
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null
  if (value.box !== null && value.box !== undefined) {
    if (!isObject(value.box)) throw new Error("'prompt.box' must be an object or null")
    box = {
      x0: num(value.box, 'x0'),
      y0: num(value.box, 'y0'),
      x1: num(value.box, 'x1'),
      y1: num(value.box, 'y1'),
    }
  }
  const prompt: ObjectPrompt = { points, box }
  if (typeof value.granularity === 'string') prompt.granularity = value.granularity as ObjectPrompt['granularity']
  return prompt
}

async function dispatch(method: string, params: Params, ctx: BridgeContext): Promise<unknown> {
  const { editor, photos, presets } = ctx

  switch (method) {
    case 'status':
      return {
        app: 'Cosmic Lights',
        version: packageJson.version,
        folderPath: photos.folderPath,
        photoCount: photos.photos.length,
        selectedIndex: photos.selectedIndex,
        activePhotoPath: editor.activePhotoPath,
        imageDirty: editor.imageDirty,
        image: editor.image === null ? null : {
          fileName: editor.image.fileName,
          width: editor.image.width,
          height: editor.image.height,
          source: editor.image.source,
        },
        canUndo: editor.canUndo,
        canRedo: editor.canRedo,
        trashCount: editor.trashCount,
      }

    case 'photos.list':
      return photos.photos.map((photo) => ({
        path: photo.path,
        name: photo.name,
        isRaw: photo.isRaw,
        edited: editor.editedPaths.has(photo.path),
      }))

    case 'photos.open_folder': {
      const path = str(params, 'path')
      editor.closeWelcome()
      const photoCount = await photos.openPathChecked(path)
      return { path, photoCount }
    }

    case 'photos.open': {
      const path = str(params, 'path')
      const index = photos.photos.findIndex((photo) => photo.path === path)
      if (index < 0) throw new Error('photo is not in the open folder')
      editor.closeWelcome()
      await photos.selectPhoto(index)
      return { path, index }
    }

    case 'edits.get':
      return {
        activePhotoPath: editor.activePhotoPath,
        adjustments: { ...editor.adjustments },
        curves: editor.curves,
        cropRegion: editor.cropRegion,
        cropRatio: editor.cropRatio,
        cropOrientation: editor.cropOrientation,
        orientation: editor.orientation,
        angle: editor.angle,
        geometry: editor.geometry,
        masks: editor.masks.map((mask) => ({
          id: mask.id,
          type: mask.type,
          name: mask.name,
          invert: mask.invert,
          adjustments: { ...mask.adjustments },
          prompt: mask.prompt,
        })),
        activeMaskId: editor.activeMaskId,
        canUndo: editor.canUndo,
        canRedo: editor.canRedo,
      }

    case 'edits.set': {
      const adjustments = finiteRecord(params.adjustments, 'adjustments')
      for (const [key, value] of Object.entries(adjustments)) editor.setAdjustment(key, value)
      commitIfRequested(params, editor)
      return { applied: Object.keys(adjustments).length }
    }

    case 'edits.reset':
      confirmWrite(params)
      editor.resetAdjustements()
      commitIfRequested(params, editor)
      return { ok: true }

    case 'curve.set': {
      const channel = str(params, 'channel') as ChannelId
      if (!CHANNELS.includes(channel)) throw new Error(`unknown curve channel: ${channel}`)
      const points = validateCurvePoints(params.points)
      editor.setCurve(channel, points)
      commitIfRequested(params, editor)
      return { channel, points: points.length }
    }

    case 'curve.reset':
      confirmWrite(params)
      editor.resetCurves()
      commitIfRequested(params, editor)
      return { ok: true }

    case 'presets.list': {
      const all: Preset[] = [...BUILTIN_PRESETS, ...presets.presets]
      return all.map((preset) => ({ id: preset.id, name: preset.name, kind: preset.kind }))
    }

    case 'presets.apply': {
      const id = str(params, 'id')
      const preset = [...BUILTIN_PRESETS, ...presets.presets].find((item) => item.id === id)
      if (preset === undefined) throw new Error(`unknown preset: ${id}`)
      editor.applyPreset(preset)
      commitIfRequested(params, editor)
      return { id, name: preset.name }
    }

    case 'presets.copy':
      await editor.copyAdjustments(params.photoPath === undefined ? undefined : str(params, 'photoPath'))
      return { ok: true }

    case 'presets.paste':
      if (!editor.hasCopiedAdjustments) throw new Error('no copied adjustments to paste')
      editor.pasteAdjustments()
      commitIfRequested(params, editor)
      return { ok: true }

    case 'crop.set': {
      const value = params.region
      if (value === null) editor.setCrop(null)
      else {
        if (!isObject(value)) throw new Error("'region' must be an object or null")
        editor.setCrop({
          x: num(value, 'x'),
          y: num(value, 'y'),
          width: num(value, 'width'),
          height: num(value, 'height'),
        })
      }
      commitIfRequested(params, editor)
      return { ok: true }
    }

    case 'crop.clear':
      editor.clearCrop()
      commitIfRequested(params, editor)
      return { ok: true }

    case 'orientation.set': {
      switch (str(params, 'action')) {
        case 'cw': editor.rotateCw(); break
        case 'ccw': editor.rotateCcw(); break
        case 'flipH': editor.flipH(); break
        case 'flipV': editor.flipV(); break
        case 'reset': editor.resetOrientation(); break
        case 'angle': editor.setRotationAngle(num(params, 'angle')); break
        default: throw new Error('unknown orientation action')
      }
      commitIfRequested(params, editor)
      return editor.orientation
    }

    case 'geometry.set': {
      const values = finiteRecord(params.values, 'values')
      const allowed: readonly string[] = [
        'distortion', 'perspectiveV', 'perspectiveH', 'scaleX', 'scaleY', 'offsetX', 'offsetY',
      ]
      for (const [key, value] of Object.entries(values)) {
        if (!allowed.includes(key)) throw new Error(`unknown geometry control: ${key}`)
        editor.setGeometry(key as keyof Geometry, value)
      }
      commitIfRequested(params, editor)
      return editor.geometry
    }

    case 'masks.add': {
      const type = str(params, 'type') as MaskType
      if (!MASK_TYPES.includes(type)) throw new Error(`unknown mask type: ${type}`)
      const id = editor.addMask(type)
      if (id === null) throw new Error('mask limit reached')
      commitIfRequested(params, editor)
      return { id, type }
    }

    case 'masks.remove': {
      const id = str(params, 'id')
      if (!editor.masks.some((mask) => mask.id === id)) throw new Error(`unknown mask: ${id}`)
      editor.removeMask(id)
      commitIfRequested(params, editor)
      return { ok: true }
    }

    case 'masks.set_adjustment':
      editor.setMaskAdjustment(str(params, 'id'), str(params, 'key'), num(params, 'value'))
      commitIfRequested(params, editor)
      return { ok: true }

    case 'masks.object_prompt':
      editor.setObjectPrompt(str(params, 'id'), parsePrompt(params.prompt))
      commitIfRequested(params, editor)
      return { ok: true }

    case 'masks.retry':
      editor.retryMask(str(params, 'id'))
      return { ok: true }

    case 'denoise.start': {
      const result = await editor.denoiseImage()
      return { result }
    }

    case 'denoise.cancel':
      editor.cancelDenoise()
      return { ok: true }

    case 'history.undo':
      editor.undo()
      return { canUndo: editor.canUndo, canRedo: editor.canRedo }

    case 'history.redo':
      editor.redo()
      return { canUndo: editor.canUndo, canRedo: editor.canRedo }

    case 'history.get':
      return {
        activeHistoryId: editor.activeHistoryId,
        entries: editor.historyEntries.map((entry) => ({
          id: entry.id,
          timestamp: entry.timestamp,
          kind: entry.kind,
          label: formatHistoryChange(entry, i18n.t.bind(i18n) as TFunction),
          labelKey: entry.labelKey,
          labelParams: entry.labelParams ?? {},
          subjectKey: entry.subjectKey ?? null,
          controlKey: entry.controlKey ?? null,
          changeCount: entry.changes.length,
        })),
      }

    case 'history.jump':
      editor.jumpToHistory(str(params, 'id'))
      return { ok: true }

    case 'edits.save_sidecar':
      if (editor.activePhotoPath === null) throw new Error('no photo is open')
      await editor.flushActivePhoto()
      return { path: `${editor.activePhotoPath}.cosmiclights` }

    case 'edits.reset_all':
      confirmWrite(params)
      editor.resetAdjustements()
      editor.resetCurves()
      editor.clearCrop()
      editor.resetOrientation()
      editor.resetGeometry()
      for (const mask of [...editor.masks]) editor.removeMask(mask.id)
      commitIfRequested(params, editor)
      return { ok: true }

    case 'export.write': {
      confirmWrite(params)
      const path = str(params, 'path')
      const format = str(params, 'format') as ExportFormat
      if (!['jpeg', 'png', 'webp'].includes(format)) {
        throw new Error(`unsupported export format: ${format}`)
      }
      if (editor.image === null) throw new Error('no photo is open')
      const quality = params.quality === undefined ? 90 : num(params, 'quality')
      const blob = await renderExportBlob({
        image: editor.image,
        adjustments: editor.adjustments,
        curves: editor.curves,
        cropRegion: editor.cropRegion,
        masks: editor.masks,
        maskAlphas: editor.maskAlphas.current,
        orientation: editor.orientation,
        geometry: editor.geometry,
        format,
        quality,
      })
      if (blob === null) throw new Error('the export encoder is not available')
      const bytes = new Uint8Array(await blob.arrayBuffer())
      await invoke('mcp_write_file', { path, bytes: Array.from(bytes) })
      const size = exportDimensions(
        editor.cropRegion,
        editor.image.width,
        editor.image.height,
        editor.orientation,
      )
      return { path, bytes: bytes.length, width: size.width, height: size.height }
    }

    case 'fs.create_directory':
      return invoke<string>('create_directory', {
        parentPath: str(params, 'parentPath'),
        name: str(params, 'name'),
      })

    case 'fs.delete_directory':
      confirmWrite(params)
      await invoke<void>('delete_directory', { path: str(params, 'path') })
      return { ok: true }

    case 'trash.list':
      return listTrashEntries()

    case 'trash.count':
      return countTrashEntries()

    case 'trash.move':
      confirmWrite(params)
      const rating = params.rating === undefined || params.rating === null
        ? null
        : num(params, 'rating')
      if (rating !== null && (!Number.isInteger(rating) || rating < 1 || rating > 5)) {
        throw new Error('rating must be an integer between 1 and 5')
      }
      await photos.movePhotoToTrash(str(params, 'photoPath'), rating)
      return { ok: true }

    case 'trash.restore': {
      const entry = await restoreTrashEntry(str(params, 'id'))
      notifyPhotoRestored(entry)
      return entry
    }

    case 'trash.delete':
      confirmWrite(params)
      await permanentlyDeleteTrashEntry(str(params, 'id'))
      return { ok: true }

    case 'trash.empty':
      confirmWrite(params)
      await emptyTrash()
      return { ok: true }

    default:
      throw new Error(`unknown MCP method: ${method}`)
  }
}

/**
 * Invisible component mounted inside `EditorProvider`. It is the only place
 * where an external MCP client can reach the live editor state: requests are
 * routed through a local event from the Rust bridge, executed with the very
 * same hooks the visible panels use, and answered back through `mcp_respond`.
 */
export function McpBridge({ photos, presets }: McpBridgeProps) {
  const editorState = useEditor()
  const editorRef = useRef(editorState)
  const photoRef = useRef(photos)
  const presetRef = useRef(presets)

  // The listener is installed once; refs keep the freshest state without
  // re-subscribing on every slider movement.
  editorRef.current = editorState
  photoRef.current = photos
  presetRef.current = presets

  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    let unlisten: UnlistenFn | undefined
    let queue = Promise.resolve()

    void listen<{ id: number; method: string; params?: Params }>(REQUEST_EVENT, async ({ payload }) => {
      const result: BridgeResult = { ok: false, value: null, error: null }
      try {
        const execute = async () => {
          if (cancelled) throw new Error('Editor bridge was closed')
          result.value = await dispatch(payload.method, payload.params ?? {}, {
            editor: editorRef.current,
            photos: photoRef.current,
            presets: presetRef.current,
          })
        }
        // Cancellation must bypass a denoise waiting in the normal edit queue.
        if (payload.method === 'denoise.cancel') await execute()
        else {
          const task = queue.then(execute)
          queue = task.catch(() => {})
          await task
        }
        result.ok = true
      } catch (error) {
        result.error = error instanceof Error ? error.message : String(error)
        logger.error(`MCP ${payload.method} failed`, error)
      }
      try {
        await invoke('mcp_respond', { id: payload.id, result })
      } catch (error) {
        logger.error('MCP could not answer the app', error)
      }
    }).then((fn) => {
      if (cancelled) {
        fn()
        return
      }
      unlisten = fn
      // Only accept calls once the listener is actually installed.
      void invoke('mcp_ready', { ready: true }).catch((error) => {
        logger.error('MCP could not mark the bridge as ready', error)
      })
    }).catch((error) => {
      logger.error('MCP could not install the editor listener', error)
    })

    return () => {
      cancelled = true
      unlisten?.()
      void invoke('mcp_ready', { ready: false }).catch(() => {})
    }
  }, [])

  return null
}
