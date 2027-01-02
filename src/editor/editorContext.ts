import { createContext, use, type Dispatch, type RefObject, type SetStateAction } from 'react'
import { type CanvasView } from './crop'
import type { CropOrientation } from './editorReducer'
import type { ChannelId, CurvePoint, Curves } from './curves'
import type { CropRegion, ImageState, ImageStatus } from './image'
import type { ImageSource } from './decodeImage'
import type {
  BrushSettings,
  BrushStroke,
  DuplicateMaskOptions,
  GradientLine,
  Mask,
  MaskType,
  ObjectPrompt,
  RadialShape,
} from './masks'
import type { Preset } from './presets'
import type { MaskAlphaCache, MaskStatus } from './segmentation/types'
import type { Orientation, TurnDirection } from './rotation'
import type { Geometry } from './geometry'
import type { HistoryEntry } from './historyDiff'
import type { HistoryBranch } from './editorHistory'
import type { HistoryMergePlan, MergeResolutions } from './historyMerge'
// import type { EditSnapshot } from './sidecar'

/**
 * One-shot signal that a 90° rotation was just applied, so the canvas can play
 * the spin animation. Transient view state — never part of the undo history.
 *
 * `id` changes on every rotation (even repeats in the same direction) so the
 * canvas effect re-fires each time; `direction` is which way the user turned.
 */
export interface RotationSpin {
  direction: TurnDirection
  id: number
}

export type CropOverlayType = 'thirds' | 'diagonal' | 'spiral' | 'square';

/** Resultado de un pase de denoise, usado por el badge del panel. */
export type DenoiseResult = 'done' | 'cancelled' | 'error'

/** The two images from the last denoise comparison, as blob URLs. */
export interface DenoiseComparison {
  /** Photo as received before the native filter. */
  beforeUrl: string
  /** Resultado del filtro nativo. */
  afterUrl: string
}


/**
 * Shared editor state. For now it holds the live adjustment values; the canvas
 * and other panels will read from the same store as the app grows.
 */
export interface EditorState {
  /** Current adjustment values, keyed by `SliderOption.key`. */
  adjustments: Record<string, number>
  /** Current tone-curve control points, keyed by channel. */
  curves: Curves
  /** Decoded RAW image ready to draw, or `null` if none is open. */
  image: ImageState
  /** Load/decode status of the current image. */
  imageStatus: ImageStatus
  /** Whether the current image has unsaved changes. */
  imageDirty: boolean
  /** True after the native denoiser replaced the pixels; the WebGL pass must skip luma denoise. */
  nativeDenoised: boolean
  /** True while the native denoiser runs; image sliders are locked until it finishes. */
  isDenoising: boolean
  /** Stops the current pass, including inside the native filter. */
  cancelDenoise: () => void
  /**
   * Decodes a photo and stores the result for the canvas to draw.
   *
   * `source` may be a `File` (picker/drop) or a reader (folder library). A
   * reader is only invoked after the optional preview is on screen, so opening
   * a photo never waits for a 40 MB disk read before showing something.
   *
   * `isCurrent` lets a caller cancel a decode that became stale while it was
   * running (e.g. the user kept scrolling the strip): the decoded frame is
   * discarded instead of overwriting the newer photo.
   */
  loadImage: (
    source: File | (() => Promise<File>),
    isCurrent?: () => boolean,
    preview?: () => Promise<{ bitmap: ImageBitmap; fileName: string; source: ImageSource } | null>,
    options?: { sidecarPath?: string | null },
  ) => Promise<void>
  /**
   * Applies the native NLM denoiser to the open image and replaces its pixels.
   * Returns whether it finished, stopped, or failed so the status badge matches.
   */
  denoiseImage: (onProgress?: (percent: number) => void) => Promise<DenoiseResult>
  /** Before/after pair from the last denoise, or `null` if there is no comparison. */
  denoiseComparison: DenoiseComparison | null
  /** Whether the before/after comparison dialog is open. */
  denoiseComparisonOpen: boolean
  /** Opens the before/after comparison dialog. */
  openDenoiseComparison: () => void
  /** Closes the before/after comparison dialog (keeps the images for reuse). */
  closeDenoiseComparison: () => void
  /** Updates a single adjustment value. */
  setAdjustment: (key: string, value: number) => void
  /** Replaces the control points of one curve channel. */
  setCurve: (channel: ChannelId, points: CurvePoint[]) => void
  /** Restores every curve channel to the identity line. */
  resetCurves: () => void
  /** Resets all the adjustements */
  resetAdjustements: () => void
  /**
   * Replaces the global develop (sliders + curves) with a preset's. Every slider
   * the preset does not name goes back to its default, so the result matches the
   * panel's thumbnail whatever was set before. Crop, orientation and masks are
   * left alone.
   */
  applyPreset: (preset: Preset) => void
  /**
   * Copies edit settings to the app's internal clipboard. With no path it uses
   * the open photo; otherwise it reads that photo's saved settings from disk.
   */
  copyAdjustments: (photoPath?: string) => Promise<void>
  /** Applies copied global adjustments and curves, preserving the destination's framing and masks. */
  pasteAdjustments: () => void
  /** Whether there are copied settings ready to paste. */
  hasCopiedAdjustments: boolean
  /**
   * Photos whose saved settings differ from the defaults, keyed by path.
   * The sidecar on disk is the source of truth; this is its reactive mirror.
   */
  editedPaths: ReadonlySet<string>
  /** Absolute path of the open photo, or `null` when none is open. */
  activePhotoPath: string | null
  /**
   * Moves every path-keyed value after a photo is renamed on disk, so later
   * autosaves keep targeting the renamed sidecar and the strip keeps its
   * edited marker.
   */
  rekeyPhotoPath: (previousPath: string, nextPath: string, nextName?: string) => void
  /** Same as `rekeyPhotoPath`, but for every photo below a renamed folder. */
  rekeyPhotoFolder: (previousPath: string, nextPath: string) => void
  /** Live edited state of the open photo, including changes not yet persisted. */
  activePhotoEdited: boolean
  /** Number of valid photos currently stored in the app's trash. */
  trashCount: number
  /** Refreshes the trash count from the desktop backend. */
  refreshTrashCount: () => Promise<void>
  /**
   * Rebuilds the edited flags from the sidecars on disk when a folder opens.
   * Only small JSON files are read — no photo is decoded or applied.
   */
  syncEditedPaths: (photoPaths: string[]) => Promise<void>
  /** Current crop region in image pixels, or `null` for the full frame. */
  cropRegion: CropRegion | null
  /** Sets (or replaces) the crop region; `null` clears it. */
  setCrop: (region: CropRegion | null) => void
  /** Clears the crop, restoring the full frame. */
  clearCrop: () => void
  /** Selected aspect-ratio label: 'Original' | '1:1' | ... | 'Free'. */
  cropRatio: string
  /** Updates the selected aspect-ratio label. */
  setCropRatio: (ratio: string) => void
  /** Whether the crop frame faces landscape or portrait for the selected ratio. */
  cropOrientation: CropOrientation
  /** Sets the crop frame to its landscape or portrait orientation. */
  setCropOrientation: (orientation: CropOrientation) => void
  /** Whether the reset-confirmation dialog is open. */
  resetDialogOpen: boolean
  /** Opens the reset-confirmation dialog (from the Canvas menu or a shortcut). */
  openResetDialog: () => void
  /** Closes the reset-confirmation dialog. */
  closeResetDialog: () => void
  resetImage: () => void
  resetHistory: () => void
  canResetHistory: boolean
  canResetImage: boolean
  /** Reverts to the previous committed checkpoint. No-op when `canUndo` is false. */
  undo: () => void
  /** Reapplies the next checkpoint after an undo. No-op when `canRedo` is false. */
  redo: () => void
  /** Leave historical inspection and restore the active variant tip. */
  returnToHistoryTip: () => void
  /**
   * Checkpoints the current state as one undo step. Called on gesture end
   * (slider release, curve pointer-up, crop apply). A commit with no change
   * since the last checkpoint is a no-op, so over-calling it is safe.
   */
  commit: () => void
  /**
   * An opaque token whose **identity** changes whenever the committed state
   * does — a slider released, Auto pressed, an undo taken. Compare it by
   * reference (or put it in a dependency array); never read into it.
   *
   * What it is for: it is the app's only signal that the user has *finished* a
   * gesture rather than being in the middle of one. Anything that would rather
   * react to a settled edit than to every intermediate value — the quality
   * denoise being the first — can watch this instead of guessing with a timer.
   * A commit that changes nothing is a no-op upstream, so this does not move for
   * one.
   */
  commitToken: object
  /**
   * Session timeline for the open photo, oldest first. It includes the initial
   * state and stays aligned with undo/redo: an undone entry is still listed so
   * it can be redone or jumped to.
   */
  historyBranches: HistoryBranch[]
  activeHistoryBranchId: string
  /** Select the variant at its latest committed step. */
  switchHistoryBranch: (id: string) => void
  /** Inspect a specific step without changing the branch tip. */
  jumpToHistoryNode: (branchId: string, entryId: string) => void
  createHistoryBranch: (sourceBranchId: string, entryId: string) => void
  canCreateHistoryBranch: boolean
  renameHistoryBranch: (id: string, name: string) => void
  deleteHistoryBranch: (id: string) => void
  canMergeHistory: boolean
  previewHistoryMerge: (sourceBranchId: string) => HistoryMergePlan | null
  mergeHistoryBranch: (plan: HistoryMergePlan, resolutions: MergeResolutions) => void
  historyEntries: HistoryEntry[]
  /** Id of the entry matching the current checkpoint. */
  activeHistoryId: string
  /**
   * Removes one step from the session timeline. Deleting the current step
   * returns the photo to the previous checkpoint (like undo); deleting an
   * older or future step only rewrites the labels and leaves the photo as is.
   * The initial entry cannot be deleted.
   */
  deleteHistoryEntry: (id: string) => void
  /**
   * Moves the photo to one step of the timeline. Steps before it stay undoable
   * and steps after it stay redoable, so jumping does not destroy history.
   */
  jumpToHistory: (id: string) => void
  /** Whether there is a checkpoint to undo back to. */
  canUndo: boolean
  /** Whether there is an undone checkpoint to redo. */
  canRedo: boolean
  /** Local-adjustment masks, oldest first. */
  masks: Mask[]
  /** Id of the selected mask, or `null` if none is selected. */
  activeMaskId: string | null
  /**
   * Creates a mask of the given type (with a unique default name), appends it
   * and selects it. No-op once {@link MAX_MASKS} is reached. Returns the new
   * mask's id, or `null` if the cap blocked it.
   */
  addMask: (type: MaskType) => string | null
  /**
   * Copies an existing mask — geometry, prompt, adjustments and generated alpha
   * alike — under a new id, appends it and selects it.
   *
   * Refuses (returns `null`) when the source is gone, when the cap is reached,
   * or when an AI mask's alpha has not arrived yet: without it the copy would be
   * permanently empty, since only the original's segmentation was ever run.
   *
   * @param id - The mask to copy.
   * @param name - Display name for the copy; the caller translates it.
   * @param options - Which parts to change on the way; a plain copy by default.
   */
  duplicateMask: (id: string, name: string, options?: DuplicateMaskOptions) => string | null
  /** Removes a mask by id; clears the selection if it was the active one. */
  removeMask: (id: string) => void
  /** Selects a mask (or clears the selection with `null`). */
  setActiveMask: (id: string | null) => void
  /** Updates a single adjustment value of one mask. */
  setMaskAdjustment: (id: string, key: string, value: number) => void
  /** Toggles whether a mask affects the area outside its selection. */
  setMaskInvert: (id: string, invert: boolean) => void
  /** Renames a mask. */
  renameMask: (id: string, name: string) => void
  /** Appends a freehand brush stroke to a brush or AI mask refinement. */
  addBrushStroke: (id: string, stroke: BrushStroke) => void
  /** AI mask currently in brush-refinement mode, if any. */
  refiningMaskId: string | null
  /** Enters or leaves brush-refinement mode for an AI mask. */
  setRefiningMaskId: (id: string | null) => void
  /**
   * Live brush-tool settings (size/hardness/add-erase). Transient UI state, like
   * {@link maskOverlayHidden}: strokes carry their own copy, so this never
   * belongs in the undo history.
   */
  brush: BrushSettings
  /** Patches the brush settings; unlisted fields keep their current value. */
  setBrush: (patch: Partial<BrushSettings>) => void
  /** Sets (or replaces) the gradient ramp of a `linear` mask. */
  setMaskGradient: (id: string, gradient: GradientLine) => void
  /**
   * Sets the prompt of an `object` mask and re-segments it against the model.
   * Call it on every refinement — each click, shift-click or box — with the
   * **whole** prompt, in normalised [0,1] image coordinates.
   *
   * The first prompt of an image is slow (it encodes the image); the rest only
   * run the mask decoder, so refining feels immediate.
   */
  setObjectPrompt: (id: string, prompt: ObjectPrompt) => void
  /**
   * Whether the red mask overlay is temporarily hidden — set while a mask slider
   * is being dragged so the adjustment is visible, cleared on release.
   */
  maskOverlayHidden: boolean
  /** Shows/hides the mask editing overlay (transient UI state, not undoable). */
  setMaskOverlayHidden: (hidden: boolean) => void
  /** Whether the canvas renders the untouched original (defaults, full frame). */
  showOriginal: boolean
  /** Shows/hides the original-state preview (transient view state, not undoable). */
  setShowOriginal: (value: boolean) => void
  /**
   * Alphas generated for AI masks, keyed by mask id.
   *
   * A ref, not state: the pixels are heavy and stay out of the undo history.
   * **Mutating it re-renders nothing** — bump the owning mask's `version` to
   * produce the frame that uploads the new alpha. Read `.current` from an effect
   * or a handler, never during render.
   */
  maskAlphas: RefObject<MaskAlphaCache>
  /**
   * Segmentation progress per AI mask, keyed by mask id. Masks with no entry
   * are either hand-painted or have not started.
   */
  maskStatus: Map<string, MaskStatus>
  /**
   * Download progress of the segmentation model, 0..100, or `null` when it is
   * not downloading (already cached, or done). Global: there is one model.
   *
   * A mask that is `loading` while this is `null` is *inferring*, which is the
   * distinction the user needs — the download is slow but happens once, while
   * inference is slow on every request and has no progress to report.
   */
  modelProgress: number | null
  /** Re-runs the segmentation of a failed AI mask. */
  retryMask: (id: string) => void
  /** Giros de 90° y volteos aplicados a la imagen. */
  orientation: Orientation
  /** Gira la imagen 90° en sentido horario. */
  rotateCw: () => void
  /** Gira la imagen 90° en sentido antihorario. */
  rotateCcw: () => void
  /** Espeja lo mostrado izquierda↔derecha. */
  flipH: () => void
  /** Espeja lo mostrado arriba↔abajo. */
  flipV: () => void
  /** Restores the original orientation. */
  resetOrientation: () => void
  /**
   * Transient signal fired by {@link rotateCw}/{@link rotateCcw} so the canvas
   * can animate the quarter turn. `null` until the first rotation. Not undoable.
   */
  rotationSpin: RotationSpin | null
  setMaskRadial: (id: string, radial: RadialShape) => void;
  setRotationAngle: (angleDeg: number) => void
  cropPreview: boolean
  setCropPreview: (preview: boolean) => void
  aligningHorizon: boolean
  setAligningHorizon: (active: boolean) => void
  angle: number
  /** Lens distortion, perspective, scale, and shift. */
  geometry: Geometry
  /**
   * Moves a geometry control. Transient like {@link setAdjustment}: the
   * `commit` belongs in the slider’s `onChangeEnd`, not here, or every drag
   * tick would become an undo step.
   */
  setGeometry: (key: keyof Geometry, value: number) => void
  /** Resets all seven geometry controls to zero. */
  resetGeometry: () => void
  cropOverlay: CropOverlayType | null
  setCropOverlay: (overlay: CropOverlayType | null) => void
  clearImage: () => void
  /** Waits for the active photo's pending sidecar write to finish. */
  flushActivePhoto: () => Promise<void>
  /** Whether the first-run welcome screen is currently shown. */
  showWelcome: boolean
  /** Returns the user to the welcome screen. */
  openWelcome: () => void
  /** Leaves the welcome screen and opens the editor. */
  closeWelcome: () => void
  userGuideOpened: boolean
  openUserGuide: () => void
  closeUserGuide: () => void
  openImportPictures: () => void
  closeImportPictures: () => void
}

/**
 * The subset of editor state that changes on a human timescale: which photo is
 * open, whether it is decoding/denoising, the mask list, and the saved-edited
 * flags. It deliberately leaves out `adjustments` and `curves`, which move on
 * every slider tick.
 *
 * Why it exists: {@link EditorState} is one context, so any change to it
 * re-renders every consumer. Dragging a slider therefore re-rendered the whole
 * editor window — including the file tree and every visible filmstrip
 * thumbnail — dozens of times per second, even though none of them read the
 * adjustment. Components that only need the slow fields subscribe here instead,
 * and React can skip them while the sliders move. The canvas, panels and
 * controls still read {@link useEditor}, because they *do* need the live
 * values.
 */
export interface EditorStatusState {
  brush: EditorState['brush']
  setBrush: EditorState['setBrush']
  cropPreview: boolean
  image: ImageState
  imageStatus: ImageStatus
  /** Whether the open photo differs from its saved state; moves on commit, not per tick. */
  imageDirty: boolean
  /** Whether the canvas is showing the untouched original instead of the edits. */
  showOriginal: boolean
  /** Whether there is a checkpoint to undo/redo; moves on commit, not per tick. */
  canUndo: boolean
  canRedo: boolean
  canResetImage: boolean
  isDenoising: boolean
  masks: Mask[]
  activeMaskId: string | null
  maskOverlayHidden: boolean
  refiningMaskId: string | null
  showWelcome: boolean
  userGuideOpened: boolean
  importPicturesOpened: boolean
  editedPaths: ReadonlySet<string>
  activePhotoPath: string | null
  activePhotoEdited: boolean
  trashCount: number
  hasCopiedAdjustments: boolean
  /** Stable delegates to the editor's actions; their identity never changes. */
  loadImage: EditorState['loadImage']
  clearImage: EditorState['clearImage']
  copyAdjustments: EditorState['copyAdjustments']
  pasteAdjustments: EditorState['pasteAdjustments']
  openResetDialog: EditorState['openResetDialog']
  setShowOriginal: EditorState['setShowOriginal']
  undo: EditorState['undo']
  redo: EditorState['redo']
  returnToHistoryTip: EditorState['returnToHistoryTip']
  closeWelcome: EditorState['closeWelcome']
  openWelcome: EditorState['openWelcome']
  openUserGuide: EditorState['openUserGuide']
  closeUserGuide: EditorState['closeUserGuide']
  refreshTrashCount: EditorState['refreshTrashCount']
  syncEditedPaths: EditorState['syncEditedPaths']
  flushActivePhoto: EditorState['flushActivePhoto']
  rekeyPhotoPath: EditorState['rekeyPhotoPath']
  rekeyPhotoFolder: EditorState['rekeyPhotoFolder']
  openImportPictures: EditorState['openImportPictures']
  closeImportPictures: EditorState['closeImportPictures']
}

export const EditorContext = createContext<EditorState | null>(null)

export const EditorStatusContext = createContext<EditorStatusState | null>(null)

/**
 * Interactive zoom/pan, kept in its own context instead of {@link EditorState}.
 *
 * A pan mutates this on every animation frame while the mouse moves. Folding it
 * into the main store made every consumer — panels, sliders, nav bars — re-render
 * at that rate, which is what made dragging the image feel slow. Here only the
 * canvas and the overlays drawn on top of it subscribe.
 */
export interface ViewState {
  /** Preview-only highlight clipping warning, excluded from edits and exports. */
  highlightClipping: boolean
  setHighlightClipping: Dispatch<SetStateAction<boolean>>
  shadowClipping: boolean
  setShadowClipping: Dispatch<SetStateAction<boolean>>
  /** The canvas' interactive zoom/pan. Transient, never undoable. */
  view: CanvasView
  /** Replaces the zoom/pan. Accepts an updater, like `useState`. */
  setView: Dispatch<SetStateAction<CanvasView>>
}

export const ViewContext = createContext<ViewState | null>(null)

/**
 * Accesses the canvas view (zoom/pan). Must be called inside the editor tree.
 *
 * @throws if used outside of the provider.
 */
export function useView(): ViewState {
  const context = use(ViewContext)
  if (context === null) {
    throw new Error('useView must be used within an EditorProvider')
  }
  return context
}

/**
 * Accesses the editor store. Must be called inside an `EditorProvider`.
 *
 * @throws if used outside of an `EditorProvider`.
 */
export function useEditor(): EditorState {
  const context = use(EditorContext)
  if (context === null) {
    throw new Error('useEditor must be used within an EditorProvider')
  }
  return context
}

/**
 * Accesses only the editor fields that do not change while a slider is dragged.
 *
 * Use this in chrome (filmstrip, explorer shell, nav bars) so an adjustment tick
 * does not re-render it. Anything that needs `adjustments` or `curves` must keep
 * using {@link useEditor}.
 *
 * @throws if used outside of an `EditorProvider`.
 */
export function useEditorStatus(): EditorStatusState {
  const context = use(EditorStatusContext)
  if (context === null) {
    throw new Error('useEditorStatus must be used within an EditorProvider')
  }
  return context
}
