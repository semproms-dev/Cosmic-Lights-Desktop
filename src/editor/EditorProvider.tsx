import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Modal, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { buildDefaultCurves } from './curves'
import type { ChannelId, CurvePoint } from './curves'
import type { CropRegion, LoadedImage } from './image'
import { DEFAULT_CROP_ORIENTATION, IDENTITY_VIEW, type CanvasView } from './crop'
import { decodeImage, type ImageSource } from './decodeImage'
import { denoiseBitmap } from './nlm/denoiseBitmap'
import { bitmapToObjectUrl } from './bitmapToObjectUrl'
import { CHROMA_NOISE_SIGMA_AT_100, denoiseParams, lumaShapeCurve } from './noise'
import { nlmParams } from './nlm'
import { quickFilePreview } from './photoLibrary'
import { EditorContext, EditorStatusContext, ViewContext, type CropOverlayType, type DenoiseComparison, type DenoiseResult, type RotationSpin } from './editorContext'
import { editorReducer, buildInitialAdjustments, type CropOrientation, type EditorStoreState } from './editorReducer'
import { IDENTITY_GEOMETRY, type Geometry } from './geometry'
import { logger } from '../logger'
import { markFolderPerfOnce } from './folderPerf'
import { remapNestedPath } from './explorerPaths'
import { MAX_HISTORY_BRANCHES, activeHistoryEntry, canRedo, canUndo, editSnapshotOf, hasNonDefaultEdits, initHistory, snapshotHasNonDefaultEdits, hasPendingHistoryEdits, undoable, type HistoryState } from './editorHistory'
import { archiveHistory } from './historyPersistence'
import { planHistoryMerge } from './historyMerge'
import { ImageResetDialog } from './ImageResetDialog'
import type { Preset } from './presets'
import { readSidecar, readSidecarDocument, usableSnapshot, writeSidecar, type EditSnapshot } from './sidecar'
import { createMask, duplicateMask as cloneMask, DEFAULT_BRUSH, isPromptEmpty, MASK_TYPE_LABEL, MAX_MASKS, type BrushSettings, type BrushStroke, type DuplicateMaskOptions, type GradientLine, type MaskType, type ObjectPrompt, type RadialShape } from './masks'
import { fitWithin } from './segmentation/alpha'
import { createObjectCrop, placeObjectCropAlpha } from './segmentation/objectCrop'
import { TransformersSegmentationProvider, type SegmentationProvider } from './segmentation/TransformersSegmentationProvider'
import { U2NETP_INPUT_SIZE, type MaskAlphaCache, type MaskStatus, type SegmentationKind, type SubjectModel } from './segmentation/types'
import { isLinuxTauri } from './platform'
import { countTrashEntries } from './trash'
import { usePreferences } from '../preferences/PreferencesProvider'

/**
 * Undo/redo wrapper around the editor reducer. Built once at module scope:
 * `undoable(editorReducer)` returns a fresh function on every call, so building
 * it inline in `useReducer` would recreate it on each render.
 */
const historyReducer = undoable(editorReducer)

/**
 * Clones the photo at the size the generator actually consumes. A full-resolution
 * clone of a 24 MP image is ~96 MB of RGBA held on the main thread for nothing:
 * the worker would immediately scale it down anyway.
 *
 * Sky keeps the frame's aspect ratio: it is analysed by a pixel grower rather
 * than fed into U²-Netp's fixed square graph.
 */
function createInferenceBitmap(
  bitmap: ImageBitmap,
  model: SubjectModel = 'ormbg',
  kind: SegmentationKind = 'subject',
): Promise<ImageBitmap> {
  const { width, height } = kind !== 'sky' && model === 'u2netp'
    ? { width: U2NETP_INPUT_SIZE, height: U2NETP_INPUT_SIZE }
    : fitWithin(bitmap.width, bitmap.height)
  if (width === bitmap.width && height === bitmap.height) {
    return createImageBitmap(bitmap)
  }
  return createImageBitmap(bitmap, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'high',
  })
}

interface EditorProviderProps {
  children: ReactNode
}

/**
 * Provides the shared editor store to the component tree. Seeds the adjustment
 * values from every slider group and the curves from the identity line.
 */
export function EditorProvider({ children }: EditorProviderProps) {
  const { t } = useTranslation(['common'])
  const [history, dispatch] = useReducer(historyReducer, null, () =>
    initHistory({
      adjustments: buildInitialAdjustments(),
      curves: buildDefaultCurves(),
      image: null,
      imageStatus: 'idle' as const,
      imageDirty: false,
      nativeDenoised: false,
      cropRegion: null,
      cropRatio: 'Original',
      cropOrientation: DEFAULT_CROP_ORIENTATION,
      resetDialogOpen: false,
      masks: [],
      activeMaskId: null,
      orientation: {flipH: false, flipV: false, quarterTurns: 0, angleDeg: 0},
      geometry: IDENTITY_GEOMETRY,
    }),
  )
  // The full live state lives in `history.present`; everything below reads it.
  const state = history.present
  const [branchLimitOpen, setBranchLimitOpen] = useState(false)
  useEffect(() => {
    if (history.branchLimitAttempts > 0) setBranchLimitOpen(true)
  }, [history.branchLimitAttempts])

  // Transient UI: hide the red mask overlay while a mask slider is being dragged
  // so the change is visible. Not part of the editor store (never undoable).
  const [maskOverlayHidden, setMaskOverlayHidden] = useState(false)

  // Transient UI: whether the canvas shows the untouched original (default
  // sliders/curves, full frame) while the before/after control is held. Like
  // `maskOverlayHidden`, it only changes what gets rendered — never the undo
  // history or the live values.
  const [showOriginal, setShowOriginal] = useState(false)

  // Brush tool settings. Transient like the overlay flag: each stroke stores its
  // own radius/hardness/mode, so undo replays the mask exactly as painted no
  // matter where the tool sits now.
  const [brush, setBrushState] = useState<BrushSettings>(DEFAULT_BRUSH)
  const [refiningMaskId, setRefiningMaskId] = useState<string | null>(null)

  /** Patches the brush settings, leaving the untouched fields alone. */
  const setBrush = (patch: Partial<BrushSettings>) => {
    setBrushState((current) => ({ ...current, ...patch }))
  }

  // Transient UI: the native denoiser replaces the bitmap when it finishes, so
  // no image control may write a value while it is running. Not undoable.
  const [isDenoising, setIsDenoising] = useState(false)
  const denoiseController = useRef<AbortController | null>(null)

  // The initial welcome route is rendered before this provider is mounted.
  // This state only controls returning to the welcome screen from the editor.
  const [showWelcome, setShowWelcome] = useState(false)
  const openWelcome = () => setShowWelcome(true)
  const closeWelcome = () => setShowWelcome(false)
  const [userGuideOpened, setUserGuideOpened] = useState(false)
  const [importPicturesOpened, setOpenImportPictures] = useState(false);
  const openUserGuide = () => setUserGuideOpened(true)
  const closeUserGuide = () => setUserGuideOpened(false)
  const openImportPictures = () => setOpenImportPictures(true);
  const closeImportPictures = () => setOpenImportPictures(false);

  // Edit settings copied from a photo. Lives outside the store: it is a UI
  // clipboard, not an edit of the open image, and must survive photo switches.
  const adjustmentsClipboard = useRef<Pick<EditSnapshot, 'adjustments' | 'curves'> | null>(null)
  const [hasCopiedAdjustments, setHasCopiedAdjustments] = useState(false)

  // Reactive mirror of the sidecars on disk. The filmstrip needs to know which
  // photos were edited without opening (or decoding) each one of them.
  const [editedPaths, setEditedPaths] = useState<ReadonlySet<string>>(() => new Set())
  const [trashCount, setTrashCount] = useState(0)
  const refreshTrashCount = useCallback(async (): Promise<void> => {
    try {
      setTrashCount(await countTrashEntries())
    } catch (error) {
      logger.warn(`could not refresh trash count: ${String(error)}`)
    }
  }, [])
  useEffect(() => { void refreshTrashCount() }, [refreshTrashCount])
  const [activePhotoPath, setActivePhotoPath] = useState<string | null>(null)
  // The native denoise replaces pixels; sidecars only store adjustment values.
  // Keep a separate bitmap for each processed folder photo for this session.
  const denoisedImages = useRef(new Map<string, LoadedImage>())
  const setPathEdited = useCallback((path: string, edited: boolean) => {
    setEditedPaths((current) => {
      if (current.has(path) === edited) return current
      const next = new Set(current)
      if (edited) next.add(path)
      else next.delete(path)
      return next
    })
  }, [])
  const activePhotoEdited = activePhotoPath !== null && hasNonDefaultEdits(state)
  const rekeyPhotoPath = useCallback((previousPath: string, nextPath: string, nextName?: string): void => {
    if (previousPath === nextPath) return
    const cached = denoisedImages.current.get(previousPath)
    if (cached) {
      denoisedImages.current.delete(previousPath)
      denoisedImages.current.set(nextPath, { ...cached, fileName: nextName ?? cached.fileName })
    }
    if (activeSidecarPath.current === previousPath) {
      activeSidecarPath.current = nextPath
      setActivePhotoPath(nextPath)
      if (nextName !== undefined) dispatch({ type: 'RENAME_IMAGE', fileName: nextName })
    }
    setEditedPaths((current) => {
      if (!current.has(previousPath)) return current
      const next = new Set(current)
      next.delete(previousPath)
      next.add(nextPath)
      return next
    })
  }, [])
  /**
   * Moves the open sidecar and every edited marker after a whole folder is
   * renamed, so autosaves never recreate files inside the old directory.
   */
  const rekeyPhotoFolder = useCallback((previousPath: string, nextPath: string): void => {
    if (previousPath === nextPath) return
    for (const [path, image] of Array.from(denoisedImages.current)) {
      const mapped = remapNestedPath(path, previousPath, nextPath)
      if (mapped !== path) {
        denoisedImages.current.delete(path)
        denoisedImages.current.set(mapped, image)
      }
    }
    if (activeSidecarPath.current !== null) {
      const mapped = remapNestedPath(activeSidecarPath.current, previousPath, nextPath)
      if (mapped !== activeSidecarPath.current) {
        activeSidecarPath.current = mapped
        setActivePhotoPath(mapped)
      }
    }
    setEditedPaths((current) => {
      let changed = false
      const next = new Set<string>()
      for (const path of current) {
        const mapped = remapNestedPath(path, previousPath, nextPath)
        if (mapped !== path) changed = true
        next.add(mapped)
      }
      return changed ? next : current
    })
  }, [])

  /** Reads the folder's sidecars once so the whole strip is marked from the start. */
  const syncEditedPaths = useCallback(async (photoPaths: string[]): Promise<void> => {
    const sidecarsStartedAt = performance.now()
    const edited = await Promise.all(photoPaths.map(async (path) => {
      const snapshot = await readSidecar(path)
      const isEdited = snapshot !== null && snapshotHasNonDefaultEdits(snapshot)
      return isEdited ? path : null
    }))
    const editedPaths = edited.filter((path): path is string => path !== null)
    markFolderPerfOnce('sidecars-synced', {
      photos: photoPaths.length,
      editedPhotos: editedPaths.length,
      phaseMs: Math.round((performance.now() - sidecarsStartedAt) * 10) / 10,
    })
    setEditedPaths(new Set(editedPaths))
  }, [])

  // The denoiser closes the original bitmap when it swaps in the result, so the
  // before/after URLs have to be captured at that moment and kept here. Both the
  // pair and the dialog flag are transient UI state, never part of undo.
  const [denoiseComparison, setDenoiseComparison] = useState<DenoiseComparison | null>(null)
  const [denoiseComparisonOpen, setDenoiseComparisonOpen] = useState(false)
  const comparisonUrls = useRef<DenoiseComparison | null>(null)

  // Crop overlay guide choice ('thirds' | 'diagonal' | …). Transient, like the
  // canvas view: it only changes what gets drawn over the crop frame, never the
  // undo history.
  const [cropPreview, setCropPreview] = useState(false)
  const [aligningHorizon, setAligningHorizon] = useState(false)
  const [cropOverlay, setCropOverlay] = useState<CropOverlayType | null>(null)

  // One-shot spin signal for the canvas' rotation animation. Transient, like the
  // view: it only cues a CSS transition, so it must not live in the history.
  // `spinId` mints a fresh id per turn so repeats re-fire the canvas effect.
  const [rotationSpin, setRotationSpin] = useState<RotationSpin | null>(null)

  const activeSidecarPath = useRef<string | null>(null)
  const saveTimer = useRef<number | null>(null)
  const lastSavedSnapshot = useRef<string | null>(null)
  const spinId = useRef(0)

  // Generated alphas for AI masks. A ref, not state: the pixels are heavy and
  // must stay out of the undo history, which only tracks each mask's `version`.
  // Consequence: filling it redraws nothing on its own — bump the mask's
  // `version` to produce the frame that uploads the alpha to the GPU.
  const maskAlphas = useRef<MaskAlphaCache>(new Map())

  // Per-mask segmentation progress. Transient UI, like `maskOverlayHidden`:
  // re-deriving it on undo/redo would mean re-running the model.
  const [maskStatus, setMaskStatus] = useState<Map<string, MaskStatus>>(new Map())

  const [modelProgress, setModelProgress] = useState<number | null>(null)
  const providerRef = useRef<SegmentationProvider | null>(null)
  const imageId = useRef(0)
  // The bitmap currently uploaded to the canvas. A ref, not the reducer's
  // `state.image`: async loads close "the previous frame" after awaits, when
  // the render closure still points at the photo from before the click.
  const bitmapRef = useRef<ImageBitmap | null>(null)
  const objectRequests = useRef<Map<string, number>>(new Map())
  const segmentationRequests = useRef<Map<string, symbol>>(new Map())
  const masksRef = useRef(state.masks)
  masksRef.current = state.masks

  /** Revokes the comparison's blob URLs and closes its dialog, if open. */
  const clearComparison = (): void => {
    const pair = comparisonUrls.current
    comparisonUrls.current = null
    setDenoiseComparison(null)
    setDenoiseComparisonOpen(false)
    if (pair !== null) {
      URL.revokeObjectURL(pair.beforeUrl)
      URL.revokeObjectURL(pair.afterUrl)
    }
  }

  useEffect(() => {
    return () => {
      providerRef.current?.dispose()
      providerRef.current = null
      bitmapRef.current?.close()
      bitmapRef.current = null
      for (const image of denoisedImages.current.values()) image.bitmap.close()
      denoisedImages.current.clear()
      const pair = comparisonUrls.current
      comparisonUrls.current = null
      if (pair !== null) {
        URL.revokeObjectURL(pair.beforeUrl)
        URL.revokeObjectURL(pair.afterUrl)
      }
    }
  }, [])

  const ensureProvider = (): SegmentationProvider =>
    (providerRef.current ??= new TransformersSegmentationProvider({
      subjectModel: isLinuxTauri() ? 'u2netp' : 'ormbg',
      terminateWorkerWhenIdle: isLinuxTauri(),
      onModelProgress: (progress) => {
        setModelProgress(progress.phase === 'downloading' ? progress.progress : null)
      },
    }))

  const runSegmentation = async (id: string, kind: SegmentationKind, version: number): Promise<void> => {
    const request = Symbol(id)
    const requestImage = imageId.current
    segmentationRequests.current.set(id, request)
    const current = () => imageId.current === requestImage &&
      segmentationRequests.current.get(id) === request && masksRef.current.some((mask) => mask.id === id)
    try {
      const image = state.image
      if (image === null) return
      setMaskStatus((current) => new Map(current).set(id, 'loading'))
      const provider = ensureProvider()
      const model: SubjectModel = isLinuxTauri() ? 'u2netp' : 'ormbg'
      const alpha = await provider.segment(await createInferenceBitmap(image.bitmap, model, kind), kind)
      if (!current()) return
      maskAlphas.current.set(id, { ...alpha, version })
      dispatch({ type: 'SET_MASK_VERSION', id, version })
      setMaskStatus((current) => new Map(current).set(id, 'ready'))
    } catch (error) {
      if (!current()) return
      logger.error(`Segmentation failed for mask ${id} (${kind})`, error)
      setMaskStatus((current) => new Map(current).set(id, 'error'))
    } finally {
      if (segmentationRequests.current.get(id) === request) {
        segmentationRequests.current.delete(id)
        setModelProgress(null)
      }
    }
  }

  const runObjectSegmentation = async (
    id: string,
    prompt: ObjectPrompt,
    version: number,
  ): Promise<void> => {
    const request = Symbol(id)
    const requestImage = imageId.current
    segmentationRequests.current.set(id, request)
    const current = () => imageId.current === requestImage &&
      segmentationRequests.current.get(id) === request && masksRef.current.some((mask) => mask.id === id)
    try {
      const image = state.image
      if (image === null) return
      if (isPromptEmpty(prompt)) {
        setMaskStatus((current) => {
          const next = new Map(current)
          next.delete(id)
          return next
        })
        return
      }
      objectRequests.current.set(id, version)
      setMaskStatus((current) => new Map(current).set(id, 'loading'))
      const provider = ensureProvider()
      // WebKitGTK's WASM heap cannot safely hold SlimSAM's image encoder. On
      // Linux, focus the proven low-memory U²-Netp subject model on a prompt
      // crop, then place its alpha back into full-image coordinates.
      const alpha = isLinuxTauri()
        ? await (async () => {
            const crop = await createObjectCrop(image.bitmap, prompt, U2NETP_INPUT_SIZE)
            const croppedAlpha = await provider.segment(crop.bitmap, 'subject')
            return placeObjectCropAlpha(croppedAlpha, crop.bounds, U2NETP_INPUT_SIZE)
          })()
        : await provider.segmentObject(
            () => createInferenceBitmap(image.bitmap),
            imageId.current,
            prompt,
            id,
          )
      if (!current() || objectRequests.current.get(id) !== version) return
      maskAlphas.current.set(id, { ...alpha, version })
      dispatch({ type: 'SET_MASK_VERSION', id, version })
      setMaskStatus((current) => new Map(current).set(id, 'ready'))
    } catch (error) {
      // A superseded prompt is expected — the worker reports it as an error so
      // its promise can settle, but it is not a failure worth showing.
      if (!current() || objectRequests.current.get(id) !== version) return
      logger.error(`Object segmentation failed for mask ${id}`, error)
      setMaskStatus((current) => new Map(current).set(id, 'error'))
    } finally {
      if (segmentationRequests.current.get(id) === request) {
        segmentationRequests.current.delete(id)
        setModelProgress(null)
      }
    }
  }

  const setAdjustment = useCallback((key: string, value: number) => {
    dispatch({ type: 'SET', key, value })
  }, [])

  const setCurve = (channel: ChannelId, points: CurvePoint[]) => {
    dispatch({ type: 'SET_CURVE', channel, points })
  }

  const resetCurves = () => {
    dispatch({ type: 'RESET_CURVES' })
  }

  const resetAdjustements = () => {
    dispatch({ type: 'RESET_ADJUSTEMENTS' })
  }

  const applyPreset = (preset: Preset) => {
    dispatch({ type: 'APPLY_PRESET', preset })
  }

  const setCrop = (region: CropRegion | null) => {
    dispatch({ type: 'SET_CROP', cropRegion: region })
  }

  const clearCrop = () => {
    dispatch({ type: 'CLEAR_CROP' })
  }

  const setCropRatio = (ratio: string) => {
    dispatch({ type: 'SET_CROP_RATIO', ratio })
  }

  const setCropOrientation = (orientation: CropOrientation) => {
    dispatch({
      type: 'SET_CROP_ORIENTATION',
      orientation,
    })
  }

  const openResetDialog = () => {
    dispatch({ type: 'OPEN_RESET_DIALOG' })
  }

  const resetImage = () => {
    if (!state.image || state.image.preview || state.imageStatus !== 'idle' || isDenoising) return
    dispatch({ type: 'RESET_IMAGE' })
    setShowOriginal(false); setCropPreview(false); setCropOverlay(null)
    setAligningHorizon(false); setRefiningMaskId(null); setMaskOverlayHidden(false); setRotationSpin(null)
  }

  const closeResetDialog = () => {
    dispatch({ type: 'CLOSE_RESET_DIALOG' })
  }

  const undo = () => {
    dispatch({type: 'UNDO'})
  }

  const redo = () => {
    dispatch({type: 'REDO'})
  }

  const deleteHistoryEntry = (id: string) => {
    dispatch({ type: 'DELETE_HISTORY_ENTRY', id })
  }

  const jumpToHistory = (id: string) => {
    dispatch({ type: 'JUMP_TO_HISTORY', id })
  }

  const returnToHistoryTip = () => {
    dispatch({ type: 'SWITCH_HISTORY_BRANCH', id: history.activeBranchId })
  }

  const rotateCw = () => {
    dispatch({type: 'ROTATE_CW'})
    setRotationSpin({ direction: 'cw', id: ++spinId.current })
  }

  const rotateCcw = () => {
    dispatch({type: 'ROTATE_CCW'})
    setRotationSpin({ direction: 'ccw', id: ++spinId.current })
  }
  

   const flipH = () => {
    dispatch({type: 'FLIP_H'})
    setRotationSpin({ direction: 'flipH', id: ++spinId.current })
  }

  const flipV = () => {
    dispatch({type: 'FLIP_V'})
    setRotationSpin({ direction: 'flipV', id: ++spinId.current })
  }

  const resetOrientation = () => {
    dispatch({type: 'RESET_ORIENTATION'})
  }

  const setMaskRadial = (id: string, radial: RadialShape) => {
    dispatch({ type: 'SET_MASK_RADIAL', id, radial });
  }

  const commit = useCallback(() => {
    dispatch({type: 'COMMIT'})
  }, [])

  const setObjectPrompt = (id: string, prompt: ObjectPrompt): void => {
    const mask = state.masks.find((candidate) => candidate.id === id)
    if (mask === undefined) return
    dispatch({ type: 'SET_MASK_PROMPT', id, prompt })
    void runObjectSegmentation(id, prompt, mask.version + 1)
  }

  const addMask = (type: MaskType): string | null => {
    if (state.masks.length >= MAX_MASKS) return null
    const sameType = state.masks.filter((mask) => mask.type === type).length
    const mask = createMask(type, `${t(MASK_TYPE_LABEL[type])} ${sameType + 1}`)
    dispatch({ type: 'ADD_MASK', mask })
    if (type === 'subject' || type === 'background' || type === 'sky') {
      void runSegmentation(mask.id, type, mask.version + 1)
    }
    return mask.id
  }

  /**
   * Copies an existing mask, appends it and selects it.
   *
   * This lives here rather than beside the pure {@link cloneMask} because of the
   * alpha: an AI mask's pixels are not in the mask at all, they are in
   * `maskAlphas` keyed by id, and the copy has a new id. Carrying that entry
   * across is what makes an `object` copy render — it has no way to rebuild
   * itself, since its alpha came from a model run against a prompt, not from
   * geometry. Copying it also spares the generated masks (`subject`,
   * `background`, `sky`) a second segmentation for pixels already in memory.
   *
   * A mask whose alpha has not arrived yet is not copied: the duplicate would be
   * permanently empty (nothing would ever fill its cache entry), so the caller
   * is told `null` rather than being handed a dead mask.
   *
   * @param id - The mask to copy. `null` if it is gone, still segmenting, or the
   * cap is reached.
   * @param name - Display name for the copy; the caller owns it, being the side
   * that can translate.
   * @param options - Passed straight to {@link cloneMask}.
   * @returns The new mask's id, or `null` if nothing was added.
   */
  const duplicateMask = (id: string, name: string, options?: DuplicateMaskOptions): string | null => {
    if (state.masks.length >= MAX_MASKS) return null
    const source = state.masks.find((mask) => mask.id === id)
    if (source === undefined) return null
    const alpha = maskAlphas.current.get(id)
    const needsAlpha = source.type === 'subject' || source.type === 'background' || source.type === 'sky' || source.type === 'object'
    if (needsAlpha && alpha === undefined) return null

    const copy = cloneMask(source, name, options)
    if (alpha !== undefined) maskAlphas.current.set(copy.id, alpha)
    // Inherit the source's status so the copy is not mistaken for a mask that
    // never ran. No segmentation is started: its alpha is already in the cache.
    const status = maskStatus.get(id)
    if (status !== undefined) setMaskStatus((current) => new Map(current).set(copy.id, status))
    dispatch({ type: 'ADD_MASK', mask: copy })
    return copy.id
  }

  const retryMask = (id: string): void => {
    const mask = state.masks.find((candidate) => candidate.id === id)
    if (mask === undefined) return
    if (mask.type === 'subject' || mask.type === 'background' || mask.type === 'sky') {
      void runSegmentation(id, mask.type, mask.version + 1)
      return
    }
    if (mask.type === 'object' && mask.prompt !== null && !isPromptEmpty(mask.prompt)) {
      void runObjectSegmentation(id, mask.prompt, mask.version + 1)
    }
  }

  const removeMask = (id: string) => {
    dispatch({ type: 'REMOVE_MASK', id })
  }

  const setActiveMask = (id: string | null) => {
    dispatch({ type: 'SET_ACTIVE_MASK', id })
  }

  const setMaskAdjustment = (id: string, key: string, value: number) => {
    dispatch({ type: 'SET_MASK_ADJUSTMENT', id, key, value })
  }

  const setMaskInvert = (id: string, invert: boolean) => {
    dispatch({ type: 'SET_MASK_INVERT', id, invert })
  }

  const renameMask = (id: string, name: string) => {
    dispatch({ type: 'RENAME_MASK', id, name })
  }

  const addBrushStroke = (id: string, stroke: BrushStroke) => {
    dispatch({ type: 'ADD_BRUSH_STROKE', id, stroke, refinementKey: crypto.randomUUID() })
  }

  const setMaskGradient = (id: string, gradient: GradientLine) => {
    dispatch({ type: 'SET_MASK_GRADIENT', id, gradient })
  }

  const setRotationAngle = (angleDeg: number) => {
    dispatch({ type: 'SET_ROTATION_ANGLE', angleDeg })
  }

  const setGeometry = (key: keyof Geometry, value: number) => {
    dispatch({ type: 'SET_GEOMETRY', key, value })
  }

  const resetGeometry = () => {
    dispatch({ type: 'RESET_GEOMETRY' })
  }

  /** Frees the on-canvas frame and everything tied to that specific photo. */
  const releaseImage = (): void => {
    bitmapRef.current?.close()
    bitmapRef.current = null
    imageId.current += 1
    clearComparison()
    objectRequests.current.clear()
    segmentationRequests.current.clear()
    maskAlphas.current.clear()
    setMaskStatus(new Map())
    setMaskOverlayHidden(false)
    setShowOriginal(false)
    setRotationSpin(null)
    setCropOverlay(null)
  }

  const snapshotOfState = (editorState: EditorStoreState): EditSnapshot => editSnapshotOf(editorState) as EditSnapshot

  const copyAdjustments = async (photoPath?: string): Promise<void> => {
    if (photoPath === undefined || photoPath === activeSidecarPath.current) {
      adjustmentsClipboard.current = { adjustments: state.adjustments, curves: state.curves }
    } else {
      const saved = await readSidecar(photoPath)
      adjustmentsClipboard.current = saved === null ? {
        adjustments: buildInitialAdjustments(),
        curves: buildDefaultCurves(),
      } : { adjustments: saved.adjustments, curves: saved.curves }
    }
    setHasCopiedAdjustments(true)
  }

  const pasteAdjustments = () => {
    const snapshot = adjustmentsClipboard.current
    if (snapshot === null) return
    dispatch({ type: 'PASTE_ADJUSTMENTS', ...snapshot })
    dispatch({ type: 'COMMIT' })
  }

  const persistSnapshot = async (path: string | null, currentHistory: HistoryState): Promise<void> => {
    if (path === null || !currentHistory.present.image || currentHistory.present.image.preview) return
    const committed = historyReducer(currentHistory, { type: 'COMMIT' })
    const edited = hasNonDefaultEdits(committed.present)
    // Persist the pristine state too, so resetting replaces any saved edits and graph.
    const snapshot = snapshotOfState(committed.present), archive = archiveHistory(committed)
    const serialized = JSON.stringify({ snapshot, history: archive })
    if (serialized === lastSavedSnapshot.current) return
    if (await writeSidecar(path, snapshot, archive)) {
      if (activeSidecarPath.current === path) lastSavedSnapshot.current = serialized
      setPathEdited(path, edited)
    }
  }

  const flushPersist = () => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
      saveTimer.current = null
    }
    return persistSnapshot(activeSidecarPath.current, history)
  }

  const flushActivePhoto = async (): Promise<void> => {
    await flushPersist()
  }

  useEffect(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current)
    }
    const path = activeSidecarPath.current
    saveTimer.current = window.setTimeout(() => {
      void persistSnapshot(path, history)
    }, 400)
    return () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current)
        saveTimer.current = null
      }
    }
  }, [history])

  const clearImage = () => {
    void flushPersist()
    activeSidecarPath.current = null
    lastSavedSnapshot.current = null
    setActivePhotoPath(null)
    releaseImage()
    dispatch({ type: 'CLEAR_IMAGE' })
  }

  /**
   * Opens a photo in two frames, like an image viewer that shows a blurred
   * preview before the original. The first frame comes from the low-quality
   * thumbnail (already cached by the strip) or from a browser-scaled decode of
   * a dropped file; the second is the full decode. Only the second carries
   * metadata, histogram and noise, so the panels fill in once it lands.
   *
   * The reducer stays pure: all decoding and bitmap ownership lives here.
   * `isCurrent` drops replies from a photo the user has already left behind.
   */
  const loadImage = async (
    source: File | (() => Promise<File>),
    isCurrent?: () => boolean,
    preview?: () => Promise<{ bitmap: ImageBitmap; fileName: string; source: ImageSource } | null>,
    options?: { sidecarPath?: string | null },
  ): Promise<void> => {
    const stale = (): boolean => isCurrent !== undefined && !isCurrent()
    if (stale()) return
    let previewShown = false
    const flushStartedAt = performance.now()
    await flushPersist()
    if (options?.sidecarPath !== null && options?.sidecarPath !== undefined) {
      markFolderPerfOnce('previous-edit-flushed', {
        phaseMs: Math.round((performance.now() - flushStartedAt) * 10) / 10,
      })
    }
    const sidecarPath = options?.sidecarPath ?? null
    const sidecarStartedAt = performance.now()
    const savedDocument = sidecarPath !== null ? await readSidecarDocument(sidecarPath) : null
    const savedSnapshot = savedDocument?.snapshot ?? null
    if (sidecarPath !== null) {
      markFolderPerfOnce('selected-sidecar-read', {
        phaseMs: Math.round((performance.now() - sidecarStartedAt) * 10) / 10,
        found: savedSnapshot !== null,
      })
    }
    if (stale()) return
    // Suspend autosave until full pixels and history have both been restored.
    activeSidecarPath.current = null
    setActivePhotoPath(sidecarPath)
    const savedIsEdited = savedSnapshot !== null && snapshotHasNonDefaultEdits(savedSnapshot)
    if (sidecarPath !== null) setPathEdited(sidecarPath, savedIsEdited)
    lastSavedSnapshot.current = null
    try {
      dispatch({ type: 'SET_IMAGE_STATUS', status: 'loading' })

      const cached = sidecarPath === null ? undefined : denoisedImages.current.get(sidecarPath)
      if (cached !== undefined) {
        const bitmap = await createImageBitmap(cached.bitmap)
        if (stale()) {
          bitmap.close()
          return
        }
        releaseImage()
        bitmapRef.current = bitmap
        const image = { ...cached, bitmap }
        dispatch({ type: 'SET_IMAGE', image })
        if (savedSnapshot !== null) {
          const usable = usableSnapshot(savedSnapshot, image.width, image.height)
          dispatch({ type: 'RESTORE_EDIT_SNAPSHOT', snapshot: usable })
        }
        dispatch({ type: 'RESTORE_HISTORY', history: savedDocument?.history ?? null, preservePresent: true })
        dispatch({ type: 'COMMIT' })
        activeSidecarPath.current = sidecarPath
        dispatch({ type: 'REPLACE_IMAGE', image, nativeDenoised: true })
        return
      }

      // Cheap first frame. For a folder photo the library hands us the cached
      // JPEG — no disk read, no demosaic. For a picked/dropped file the browser
      // scales during decode. RAW drops have no browser preview and skip it.
      const previewStartedAt = performance.now()
      const first = preview !== undefined
        ? await preview()
        : typeof source !== 'function'
          ? await (async () => {
              const bitmap = await quickFilePreview(source)
              return bitmap === null
                ? null
                : { bitmap, fileName: source.name, source: 'developed' as const }
            })()
          : null
      if (stale()) {
        first?.bitmap.close()
        return
      }
      if (first !== null) {
        markFolderPerfOnce('selected-preview-ready', {
          phaseMs: Math.round((performance.now() - previewStartedAt) * 10) / 10,
          source: first.source,
        })
        releaseImage()
        bitmapRef.current = first.bitmap
        dispatch({
          type: 'SET_IMAGE',
          image: {
            bitmap: first.bitmap,
            width: first.bitmap.width,
            height: first.bitmap.height,
            fileName: first.fileName,
            metadata: null,
            source: first.source,
            noise: null,
            histogram: null,
            denoised: false,
            preview: true,
          },
        })
        if (savedSnapshot !== null) {
          // Sidecar coordinates refer to the full image, not its thumbnail.
          // Restore pixel-based edits only once the full frame is available.
          dispatch({ type: 'RESTORE_EDIT_SNAPSHOT', snapshot: {
            ...savedSnapshot, cropRegion: null, masks: [],
          } })
        }
        previewShown = true
      } else if (sidecarPath !== null) {
        markFolderPerfOnce('selected-preview-unavailable', {
          phaseMs: Math.round((performance.now() - previewStartedAt) * 10) / 10,
        })
      }

      // Only now — with something already on screen — read the full bytes.
      const sourceReadStartedAt = performance.now()
      const file = typeof source === 'function' ? await source() : source
      if (stale()) return
      if (sidecarPath !== null) {
        markFolderPerfOnce('selected-source-ready', {
          phaseMs: Math.round((performance.now() - sourceReadStartedAt) * 10) / 10,
          sizeMiB: Math.round((file.size / (1024 * 1024)) * 10) / 10,
        })
      }
      // SET_IMAGE above set the status to idle; keep it `loading` while the real
      // decode runs. The App's blocking overlay stays hidden while a preview is
      // up, so this only drives the disabled states and the refining badge.
      dispatch({ type: 'SET_IMAGE_STATUS', status: 'loading' })
      const decodeStartedAt = performance.now()
      const decoded = await decodeImage(file)
      if (sidecarPath !== null) {
        markFolderPerfOnce('selected-full-decode-ready', {
          phaseMs: Math.round((performance.now() - decodeStartedAt) * 10) / 10,
          width: decoded.bitmap.width,
          height: decoded.bitmap.height,
        })
      }
      if (stale()) {
        decoded.bitmap.close()
        return
      }
      const image: LoadedImage = {
        bitmap: decoded.bitmap,
        width: decoded.bitmap.width,
        height: decoded.bitmap.height,
        fileName: file.name,
        metadata: decoded.metadata,
        source: decoded.source,
        noise: decoded.noise,
        histogram: decoded.histogram,
        denoised: false,
        preview: false,
      }
      if (previewShown) {
        // Same photo, better pixels: keep sliders/crop/masks the user may have
        // touched while the preview was up. UPGRADE_IMAGE rescales any pixel
        // coordinates from the small frame to the full one.
        const previous = bitmapRef.current
        bitmapRef.current = decoded.bitmap
        previous?.close()
        dispatch({ type: 'UPGRADE_IMAGE', image })
      } else {
        releaseImage()
        bitmapRef.current = decoded.bitmap
        dispatch({ type: 'SET_IMAGE', image })
      }
      if (savedSnapshot !== null) {
        const usable = usableSnapshot(savedSnapshot, image.width, image.height)
        dispatch(previewShown
          ? { type: 'RESTORE_SNAPSHOT_SPATIAL', snapshot: usable }
          : { type: 'RESTORE_EDIT_SNAPSHOT', snapshot: usable })
      }
      dispatch({ type: 'RESTORE_HISTORY', history: savedDocument?.history ?? null, preservePresent: true })
      dispatch({ type: 'COMMIT' })
      activeSidecarPath.current = sidecarPath
    } catch (error) {
      if (stale()) return
      logger.error('loadImage failed', error)
      dispatch({ type: 'SET_IMAGE_STATUS', status: 'error' })
      throw error
    }
  }

  /** Captures both sides of a finished denoise before the original is closed. */
  const publishComparison = async (before: ImageBitmap, after: ImageBitmap): Promise<void> => {
    try {
      const pair = {
        beforeUrl: await bitmapToObjectUrl(before),
        afterUrl: await bitmapToObjectUrl(after),
      }
      // A second denoise replaces — and frees — the previous pair.
      clearComparison()
      comparisonUrls.current = pair
      setDenoiseComparison(pair)
    } catch (error) {
      // The filter succeeded: a failed preview must not be reported as an error.
      logger.error('Could not build the denoise comparison', error)
    }
  }

  /** Runs the native NLM filter on the open image and swaps in the result. */
  const denoiseImage = async (
    onProgress?: (percent: number) => void,
  ): Promise<DenoiseResult> => {
    const current = state.image
    if (!current) return 'error'

    const controller = new AbortController()
    denoiseController.current = controller
    setIsDenoising(true)
    try {
      dispatch({ type: 'SET_IMAGE_STATUS', status: 'loading' })
      // The button is "Auto": it prioritizes the σ measured from the file. If no
      // estimate is available, it falls back to the σ derived from the noise sliders.
      const sigma =
        current.noise?.lumaSigma ??
        nlmParams(
          denoiseParams({
            colorNoise: state.adjustments.colorNoise ?? 0,
            luminanceNoise: state.adjustments.luminanceNoise ?? 0,
            luminanceDetail: state.adjustments.luminanceDetail ?? 0,
          }),
        ).sigma
      // The chroma measurement has been available since the file was loaded, but until now
      // the native pass ignored it, which is why color speckles remained.
      // If there is no measurement, σ is derived from the slider as in the luma path.
      const chromaSigma =
        current.noise?.chromaSigma ??
        ((state.adjustments.colorNoise ?? 0) / 100) * CHROMA_NOISE_SIGMA_AT_100
      const filtered = await denoiseBitmap(current.bitmap, sigma, onProgress, controller.signal, {
        sigma: chromaSigma,
        lumaShape: lumaShapeCurve(current.noise),
      })
      const path = activeSidecarPath.current
      if (path !== null) {
        const cachedBitmap = await createImageBitmap(filtered)
        denoisedImages.current.get(path)?.bitmap.close()
        denoisedImages.current.set(path, { ...current, bitmap: cachedBitmap, denoised: true })
      }
      // El bitmap original sigue intacto: solo se sustituye si no se detuvo.
      // Encoding it here, before closing it, is what makes it possible to compare later.
      const previous = current.bitmap
      await publishComparison(previous, filtered)
      imageId.current += 1
      bitmapRef.current = filtered
      previous.close()
      dispatch({
        type: 'REPLACE_IMAGE',
        nativeDenoised: true,
        image: {
          ...current,
          bitmap: filtered,
          width: filtered.width,
          height: filtered.height,
          denoised: true,
        },
      })
      return 'done'
    } catch (error) {
      if (controller.signal.aborted) {
        dispatch({ type: 'SET_IMAGE_STATUS', status: 'idle' })
        return 'cancelled'
      }
      logger.error('denoiseImage failed', error)
      dispatch({ type: 'SET_IMAGE_STATUS', status: 'error' })
      return 'error'
    } finally {
      denoiseController.current = null
      setIsDenoising(false)
    }
  }

  /** Stops the current pass; C stops at the next row. */
  const cancelDenoise = () => {
    denoiseController.current?.abort()
  }

  const openDenoiseComparison = () => {
    if (comparisonUrls.current !== null) setDenoiseComparisonOpen(true)
  }

  const closeDenoiseComparison = () => setDenoiseComparisonOpen(false)

  const canCreateHistoryBranch = state.image !== null && !state.image.preview && state.imageStatus === 'idle'
    && !isDenoising && !hasPendingHistoryEdits(history)
  const canResetImage = state.image !== null && !state.image.preview && state.imageStatus === 'idle'
    && !isDenoising && hasNonDefaultEdits(state)
  const canResetHistory = state.image !== null && !state.image.preview && state.imageStatus === 'idle'
    && !isDenoising && (history.branches.length > 1 || history.entries.length > 1
      || history.branches.some((branch) => branch.name !== undefined) || hasPendingHistoryEdits(history))
  const historyCanUndo = canUndo(history)
  const historyCanRedo = canRedo(history)

  // The slow-state context has to keep the same value while a slider moves, or
  // splitting it would buy nothing. The reactive fields below are the only
  // dependencies; the actions are delegates that always read the latest closure,
  // so their identity is stable without freezing stale state.
  const statusActions = useRef({
    setBrush,
    loadImage,
    clearImage,
    copyAdjustments,
    pasteAdjustments,
    openResetDialog,
    setShowOriginal,
    undo,
    redo,
    returnToHistoryTip,
    closeWelcome,
    openWelcome,
    openUserGuide,
    closeUserGuide,
    refreshTrashCount,
    syncEditedPaths,
    flushActivePhoto,
    rekeyPhotoPath,
    rekeyPhotoFolder,
    openImportPictures,
    closeImportPictures
  })
  statusActions.current = {
    setBrush,
    loadImage,
    clearImage,
    copyAdjustments,
    pasteAdjustments,
    openResetDialog,
    setShowOriginal,
    undo,
    redo,
    returnToHistoryTip,
    closeWelcome,
    openWelcome,
    openUserGuide,
    closeUserGuide,
    refreshTrashCount,
    syncEditedPaths,
    flushActivePhoto,
    rekeyPhotoPath,
    rekeyPhotoFolder,
    openImportPictures,
    closeImportPictures
  }

  const statusValue = useMemo(
    () => ({
      brush,
      cropPreview,
      setBrush: (patch: Partial<BrushSettings>) => statusActions.current.setBrush(patch),
      image: state.image,
      imageStatus: state.imageStatus,
      imageDirty: state.imageDirty,
      showOriginal,
      canUndo: historyCanUndo,
      canResetImage,
      canRedo: historyCanRedo,
      isDenoising,
      masks: state.masks,
      activeMaskId: state.activeMaskId,
      maskOverlayHidden,
      refiningMaskId,
      showWelcome,
      userGuideOpened,
      editedPaths,
      activePhotoPath,
      activePhotoEdited,
      trashCount,
      hasCopiedAdjustments,
      importPicturesOpened,
      loadImage: (
        source: Parameters<typeof loadImage>[0],
        isCurrent?: Parameters<typeof loadImage>[1],
        preview?: Parameters<typeof loadImage>[2],
        options?: Parameters<typeof loadImage>[3],
      ) => statusActions.current.loadImage(source, isCurrent, preview, options),
      clearImage: () => statusActions.current.clearImage(),
      copyAdjustments: (photoPath?: string) => statusActions.current.copyAdjustments(photoPath),
      pasteAdjustments: () => statusActions.current.pasteAdjustments(),
      openResetDialog: () => statusActions.current.openResetDialog(),
      setShowOriginal: (value: boolean) => statusActions.current.setShowOriginal(value),
      undo: () => statusActions.current.undo(),
      redo: () => statusActions.current.redo(),
      returnToHistoryTip: () => statusActions.current.returnToHistoryTip(),
      closeWelcome: () => statusActions.current.closeWelcome(),
      openWelcome: () => statusActions.current.openWelcome(),
      openUserGuide: () => statusActions.current.openUserGuide(),
      openImportPictures: () => statusActions.current.openImportPictures(),
      closeImportPictures: () => statusActions.current.closeImportPictures(),
      closeUserGuide: () => statusActions.current.closeUserGuide(),
      refreshTrashCount: () => statusActions.current.refreshTrashCount(),
      syncEditedPaths: (paths: string[]) => statusActions.current.syncEditedPaths(paths),
      flushActivePhoto: () => statusActions.current.flushActivePhoto(),
      rekeyPhotoPath: (previousPath: string, nextPath: string, nextName?: string) =>
        statusActions.current.rekeyPhotoPath(previousPath, nextPath, nextName),
      rekeyPhotoFolder: (previousPath: string, nextPath: string) =>
        statusActions.current.rekeyPhotoFolder(previousPath, nextPath),
    }),
    [
      brush,
      cropPreview,
      state.image,
      state.imageStatus,
      state.imageDirty,
      showOriginal,
      historyCanUndo,
      canResetImage,
      historyCanRedo,
      isDenoising,
      state.masks,
      state.activeMaskId,
      maskOverlayHidden,
      refiningMaskId,
      showWelcome,
      userGuideOpened,
      editedPaths,
      activePhotoPath,
      activePhotoEdited,
      trashCount,
      hasCopiedAdjustments,
      importPicturesOpened,
    ],
  )

  return (
    <EditorContext
      value={{
        adjustments: state.adjustments,
        curves: state.curves,
        image: state.image,
        imageStatus: state.imageStatus,
        imageDirty: state.imageDirty,
        nativeDenoised: state.nativeDenoised,
        isDenoising,
        setAdjustment,
        setCurve,
        resetCurves,
        resetAdjustements,
        applyPreset,
        copyAdjustments,
        pasteAdjustments,
        hasCopiedAdjustments,
        editedPaths,
        activePhotoPath,
        rekeyPhotoPath,
        rekeyPhotoFolder,
        activePhotoEdited,
        trashCount,
        refreshTrashCount,
        syncEditedPaths,
        flushActivePhoto,
        loadImage,
        denoiseImage,
        cancelDenoise,
        denoiseComparison,
        denoiseComparisonOpen,
        openDenoiseComparison,
        closeDenoiseComparison,
        cropRegion: state.cropRegion,
        setCrop,
        clearCrop,
        cropRatio: state.cropRatio,
        setCropRatio,
        cropOrientation: state.cropOrientation,
        setCropOrientation,
        resetDialogOpen: state.resetDialogOpen,
        openResetDialog,
        closeResetDialog,
        resetImage,
        canResetHistory,
        resetHistory: () => { if (canResetHistory) dispatch({ type: 'RESET_HISTORY' }) },
        canResetImage,
        undo,
        redo,
        returnToHistoryTip,
        commit,
        // The checkpoint object itself: the reducer builds a new one only when a
        // COMMIT actually changed something, which is exactly the signal.
        commitToken: history.checkpoint,
        historyBranches: history.branches,
        activeHistoryBranchId: history.activeBranchId,
        switchHistoryBranch: (id) => dispatch({ type: 'SWITCH_HISTORY_BRANCH', id }),
        jumpToHistoryNode: (id, entryId) => dispatch({ type: 'SWITCH_HISTORY_BRANCH', id, entryId }),
        canCreateHistoryBranch,
        createHistoryBranch: (sourceBranchId, entryId) => {
          if (canCreateHistoryBranch) dispatch({ type: 'CREATE_HISTORY_BRANCH', sourceBranchId, entryId })
        },
        renameHistoryBranch: (id, name) => dispatch({ type: 'RENAME_HISTORY_BRANCH', id, name }),
        deleteHistoryBranch: (id) => dispatch({ type: 'DELETE_HISTORY_BRANCH', id }),
        canMergeHistory: canCreateHistoryBranch,
        previewHistoryMerge: (id) => planHistoryMerge(history, id),
        mergeHistoryBranch: (plan, resolutions) => dispatch({ type: 'MERGE_HISTORY_BRANCH',
          sourceBranchId: plan.sourceBranchId, targetEntryId: plan.targetEntryId, sourceEntryId: plan.sourceEntryId, resolutions }),
        historyEntries: history.entries,
        activeHistoryId: activeHistoryEntry(history).id,
        deleteHistoryEntry,
        jumpToHistory,
        canUndo: historyCanUndo,
        canRedo: historyCanRedo,
        masks: state.masks,
        activeMaskId: state.activeMaskId,
        addMask,
        duplicateMask,
        removeMask,
        setActiveMask,
        setMaskAdjustment,
        setMaskInvert,
        renameMask,
        addBrushStroke,
        refiningMaskId,
        setRefiningMaskId,
        brush,
        setBrush,
        setMaskGradient,
        setObjectPrompt,
        maskOverlayHidden,
        setMaskOverlayHidden,
        showOriginal,
        setShowOriginal,
        maskAlphas,
        maskStatus,
        modelProgress,
        retryMask,
        cropOverlay,
        setCropOverlay,
        orientation: state.orientation,
        rotateCw,
        rotateCcw,
        resetOrientation,
        flipV,
        flipH,
        rotationSpin,
        setMaskRadial,
        setRotationAngle,
        cropPreview,
        setCropPreview,
        aligningHorizon,
        setAligningHorizon,
        angle: state.orientation.angleDeg,
        geometry: state.geometry,
        setGeometry,
        resetGeometry,
        clearImage,
        showWelcome,
        openWelcome,
        closeWelcome,
        userGuideOpened,
        openUserGuide,
        closeUserGuide,
        openImportPictures,
        closeImportPictures
      }}
    >
      <EditorStatusContext value={statusValue}>
        <ViewProvider><ImageResetDialog />
          <Modal opened={branchLimitOpen}
            onClose={() => setBranchLimitOpen(false)}
            title={t('history.branchLimitTitle')} centered>
            <Text>{t('history.branchLimitMessage', { count: MAX_HISTORY_BRANCHES })}</Text>
          </Modal>
          {children}</ViewProvider>
      </EditorStatusContext>
    </EditorContext>
  )
}

/**
 * Holds the canvas zoom/pan so that changing it re-renders only the components
 * that read it. Kept as a separate provider below {@link EditorProvider}: if the
 * view lived in the main store, every pan frame would re-render all of its
 * consumers (panels, sliders, nav bars), which is what made dragging slow.
 */
function ViewProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<CanvasView>(IDENTITY_VIEW)
  const { preferences } = usePreferences()
  const [highlightClipping, setHighlightClipping] = useState(preferences.overExposure)
  const [shadowClipping, setShadowClipping] = useState(preferences.subExposure)

  // Apply new defaults before consumers render, preserving independent view toggles.
  const [previousClipping, setPreviousClipping] = useState({
    highlights: preferences.overExposure,
    shadows: preferences.subExposure,
  })
  if (previousClipping.highlights !== preferences.overExposure
    || previousClipping.shadows !== preferences.subExposure) {
    setPreviousClipping({ highlights: preferences.overExposure, shadows: preferences.subExposure })
    if (previousClipping.highlights !== preferences.overExposure) setHighlightClipping(preferences.overExposure)
    if (previousClipping.shadows !== preferences.subExposure) setShadowClipping(preferences.subExposure)
  }

  const value = useMemo(() => ({ view, setView, highlightClipping, setHighlightClipping, shadowClipping, setShadowClipping }), [view, highlightClipping, shadowClipping])
  return <ViewContext value={value}>{children}</ViewContext>
}

