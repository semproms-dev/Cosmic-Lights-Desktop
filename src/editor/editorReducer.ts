import {
  basicAdjustments,
  colorAdjustement,
  detailsAdjustement,
  effectsAdjustement,
  buildDefaults,
  buildGradingDefaults,
  buildMixerDefaults,
} from './adjustments'
import { buildDefaultCurves } from './curves'
import type { ChannelId, CurvePoint, Curves } from './curves'
import type { CropRegion, ImageState, ImageStatus, LoadedImage } from './image'
import { DEFAULT_CROP_ORIENTATION } from './crop'
import { MAX_MASKS, type BrushStroke, type GradientLine, type Mask, type ObjectPrompt, type RadialShape } from './masks'
import { presetAdjustments, presetCurves, type Preset } from './presets'
import { IDENTITY_ORIENTATION, turn, type Orientation } from './rotation'
import { IDENTITY_GEOMETRY, type Geometry } from './geometry'

export type CropOrientation = 'portrait' | 'landscape';

/**
 * Estado completo del editor: los valores de los sliders y las curvas de tono,
 * as independent slices within a single store.
 */
export interface EditorStoreState {
  /** Valores de los sliders, indexados por `SliderOption.key`. */
  adjustments: Record<string, number>
  /** Puntos de control de la curva de tonos, por canal. */
  curves: Curves
  /** Imagen RAW decodificada y lista para pintar, o `null` si no hay ninguna. */
  image: ImageState
  /** Image loading/decoding state. */
  imageStatus: ImageStatus
  /** Has the image been modified? */
  imageDirty: boolean
  /** The native filter has already run: the renderer should skip its own denoising. */
  nativeDenoised: boolean
  /** Region recortada por el usuario  */
  cropRegion: CropRegion | null
  /** Aspect ratio seleccionado en el panel: 'Original' | '1:1' | ... | 'Free'. */
  cropRatio: string
  /**
   * Crop orientation for the current ratio: `landscape` is the ratio as
   * is (`a = W/H`), and `portrait` is its reciprocal (`1/a`). Kept as a separate flag on purpose:
   * the panel’s `SegmentedControl` only lists landscape ratios, so a
   * swap should not change the label — only which side is cropped.
   */
  cropOrientation: CropOrientation
  /**
   * Is the reset confirmation dialog open? It lives in the store because
   * it can be opened from several places (the Canvas menu and a global shortcut), not just
   * desde el Canvas.
   */
  resetDialogOpen: boolean
  /** Local adjustment masks, in creation order (old → new). */
  masks: Mask[]
  /** ID of the mask selected in the panel, or `null` if none. */
  activeMaskId: string | null
  orientation: Orientation,
  /**
   * Lens distortion, perspective, scale, and shift from the Crop panel.
   *
   * A separate slice, intentionally not part of `orientation`: `orientation` is
   * discrete and lossless (except for `angleDeg`), and some code relies on that
   * — `exportDimensions` ignora los espejos, `turn` razona sobre cuartos de
   * property. Geometry is continuous and does resample.
   */
  geometry: Geometry
}

export interface EditSnapshotState {
  adjustments: Record<string, number>
  curves: Curves
  cropRegion: CropRegion | null
  cropRatio: string
  cropOrientation: CropOrientation
  masks: Mask[]
  orientation: Orientation
  geometry: Geometry
}

export type EditorAction =
  | { type: 'SET'; key: string; value: number }
  | { type: 'SET_CURVE'; channel: ChannelId; points: CurvePoint[] }
  | { type: 'RESET_CURVES' }
  | { type: 'SET_IMAGE'; image: LoadedImage }
  /** Swaps the low-quality first frame for the fully decoded photo. */
  | { type: 'UPGRADE_IMAGE'; image: LoadedImage }
  | { type: 'REPLACE_IMAGE'; image: LoadedImage; nativeDenoised?: boolean }
  | { type: 'SET_IMAGE_STATUS'; status: ImageStatus }
  | { type: 'RENAME_IMAGE'; fileName: string }
  | { type: 'CLEAR_IMAGE' }
  | { type: 'RESET_IMAGE' }
  | { type: 'RESET_ADJUSTEMENTS'}
  | { type: 'SET_CROP', cropRegion: CropRegion | null}
  | { type: 'CLEAR_CROP'}
  | { type: 'SET_CROP_RATIO'; ratio: string }
  | { type: 'SET_CROP_ORIENTATION'; orientation: CropOrientation }
  | { type: 'OPEN_RESET_DIALOG' }
  | { type: 'CLOSE_RESET_DIALOG' }
  | { type: 'ADD_MASK'; mask: Mask }
  | { type: 'REMOVE_MASK'; id: string }
  | { type: 'SET_ACTIVE_MASK'; id: string | null }
  | { type: 'SET_MASK_ADJUSTMENT'; id: string; key: string; value: number }
  | { type: 'SET_MASK_INVERT'; id: string; invert: boolean }
  | { type: 'RENAME_MASK'; id: string; name: string }
  | { type: 'ADD_BRUSH_STROKE'; id: string; stroke: BrushStroke; refinementKey: string }
  | { type: 'SET_MASK_GRADIENT'; id: string; gradient: GradientLine }
  | { type: 'SET_MASK_VERSION'; id: string; version: number }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'COMMIT' }
  | { type: 'ROTATE_CW'}
  | { type: 'ROTATE_CCW'}
  | { type: 'FLIP_H'}
  | { type: 'FLIP_V'}
  | { type: 'RESET_ORIENTATION'}
  | { type: 'SET_MASK_RADIAL',  id: string; radial: RadialShape}
  | { type: 'SET_MASK_PROMPT'; id: string; prompt: ObjectPrompt }
  | { type: 'APPLY_PRESET'; preset: Preset }
  | { type: 'SET_ROTATION_ANGLE', angleDeg: number }
  | { type: 'SET_GEOMETRY'; key: keyof Geometry; value: number }
  | { type: 'RESET_GEOMETRY' }
  | { type: 'RESTORE_EDIT_SNAPSHOT'; snapshot: EditSnapshotState }
  | { type: 'PASTE_ADJUSTMENTS'; adjustments: Record<string, number>; curves: Curves }
  | { type: 'RESTORE_SNAPSHOT_SPATIAL'; snapshot: EditSnapshotState }

/**
 * Construye el mapa inicial de sliders a partir de los cuatro grupos (Basic,
 * Color, Details, Effects) plus the grading wheels. Centralizing this avoids the bug where only
 * `basic` is seeded: a missing key reaches the shader as `NaN` and turns the
 * entire frame black without raising an error.
 */
export function buildInitialAdjustments(): Record<string, number> {
  return {
    ...buildDefaults(basicAdjustments),
    ...buildDefaults(colorAdjustement),
    ...buildDefaults(detailsAdjustement),
    ...buildDefaults(effectsAdjustement),
    // Las ruedas de grading no son `SliderOption`: cada una escribe dos claves
    // (hue and saturation), so it has its own keys.
    ...buildGradingDefaults(),
    // Neither does the color mixer: eight channels × three keys (hue, saturation, and
    // luminance). Omitting it would leave `mix*` keys undefined, which the shader would read as
    // `NaN`.
    ...buildMixerDefaults(),
    // Classic toning presets are not `SliderOption`s (neither sliders nor radios with
    // rango): `0` = ninguna, `1` = B&W, `2` = Sepia. Sembrarla a mano evita que
    // a missing key reaching the shader as `NaN` and tinting the frame.
    template: 0,
  }
}

/**
 * Applies `update` to the mask with `id` and returns a new array; the other
 * masks keep their references. Returns the same array if the mask does not exist.
 */
function updateMask(
  masks: Mask[],
  id: string,
  update: (mask: Mask) => Mask,
): Mask[] {
  return masks.map((mask) => (mask.id === id ? update(mask) : mask))
}

/**
 * Editor store reducer. Each action returns a new state without mutating
 * el anterior; los slices que no cambian conservan su referencia.
 */
export function editorReducer(
  state: EditorStoreState,
  action: EditorAction,
): EditorStoreState {
  switch (action.type) {
    // Both turns go through `turn`, which is the only thing that knows a mirror
    // reverses the direction the user sees. Never touch `quarterTurns` directly.
    case 'ROTATE_CW':
      return {
        ...state,
        orientation: turn(state.orientation, 'cw'),
        imageDirty: true
      }
    case 'ROTATE_CCW':
      return {
        ...state,
        orientation: turn(state.orientation, 'ccw'),
        imageDirty: true
      }
    case 'FLIP_H':
      return {
        ...state,
        orientation: { ...state.orientation, flipH: !state.orientation.flipH },
        imageDirty: true
      }
    case 'FLIP_V':
      return {
        ...state,
        orientation: { ...state.orientation, flipV: !state.orientation.flipV },
        imageDirty: true
      }
    case 'SET_ROTATION_ANGLE':
      // Transient, like SET: fires on every drag tick; commit() at drag end.
      return {
        ...state,
        orientation: { ...state.orientation, angleDeg: action.angleDeg },
        imageDirty: true
      }
    case 'SET_GEOMETRY':
      // Transitoria, como SET y SET_ROTATION_ANGLE: salta en cada tick del
      // arrastre y es `onChangeEnd` quien hace el commit().
      return {
        ...state,
        geometry: { ...state.geometry, [action.key]: action.value },
        imageDirty: true,
      }
    case 'RESET_GEOMETRY':
      return { ...state, geometry: IDENTITY_GEOMETRY, imageDirty: false }
    case 'PASTE_ADJUSTMENTS':
      return {
        ...state,
        adjustments: { ...buildInitialAdjustments(), ...action.adjustments },
        curves: action.curves,
        imageDirty: true,
      }
    case 'RESTORE_SNAPSHOT_SPATIAL':
      return {
        ...state,
        cropRegion: action.snapshot.cropRegion,
        cropRatio: action.snapshot.cropRatio,
        cropOrientation: action.snapshot.cropOrientation,
        masks: action.snapshot.masks,
        activeMaskId: null,
      }
    case 'RESTORE_EDIT_SNAPSHOT':
      return {
        ...state,
        adjustments: { ...buildInitialAdjustments(), ...action.snapshot.adjustments },
        curves: action.snapshot.curves,
        cropRegion: action.snapshot.cropRegion,
        cropRatio: action.snapshot.cropRatio,
        cropOrientation: action.snapshot.cropOrientation,
        masks: action.snapshot.masks,
        orientation: action.snapshot.orientation,
        geometry: { ...IDENTITY_GEOMETRY, ...action.snapshot.geometry },
        activeMaskId: null,
        imageDirty: true,
      }
    case 'SET_MASK_RADIAL':
      // Changes the pixels → bump version, like SET_MASK_GRADIENT.
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          radial: action.radial,
          version: mask.version + 1,
        })),
        imageDirty: true,
      }
    case 'SET_MASK_PROMPT':
      // Re-prompting re-segments the object → bump version so the renderer asks
      // the worker for a fresh alpha (the async AI path, like subject/sky).
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          prompt: action.prompt,
          version: mask.version + 1,
        })),
        imageDirty: true,
      }
    case 'RESET_ORIENTATION':
      return {
        ...state,
        orientation: IDENTITY_ORIENTATION,
        imageDirty: false
      }
    case 'SET':
      return {
        ...state,
        adjustments: { ...state.adjustments, [action.key]: action.value },
        imageDirty: true,
      }
    case 'SET_CURVE':
      return {
        ...state,
        curves: { ...state.curves, [action.channel]: action.points },
        imageDirty: true,
      }
    case 'RESET_CURVES':
      return { ...state, curves: buildDefaultCurves(), imageDirty: false }
    case 'SET_IMAGE':
      return { ...state, image: action.image, imageStatus: 'idle', imageDirty: false,
           cropRegion: null, cropRatio: 'Original', cropOrientation: DEFAULT_CROP_ORIENTATION,
           adjustments: buildInitialAdjustments(), curves: buildDefaultCurves(),
           masks: [], activeMaskId: null, orientation: IDENTITY_ORIENTATION,
           geometry: IDENTITY_GEOMETRY, nativeDenoised: false }
    case 'UPGRADE_IMAGE': {
      const previous = state.image
      const sx = previous !== null && previous.width > 0 ? action.image.width / previous.width : 1
      const sy = previous !== null && previous.height > 0 ? action.image.height / previous.height : 1
      const sameSize = sx === 1 && sy === 1
      const scalePoint = (point: { x: number; y: number }) => ({
        x: point.x * sx,
        y: point.y * sy,
      })
      // The preview is only ~640 px long. Anything the user managed to draw in
      // the second it was on screen was measured in those pixels, so it has to
      // follow the frame up to full resolution — otherwise the crop jumps to a
      // corner and hand-painted masks slide away from the subject.
      return {
        ...state,
        image: action.image,
        imageStatus: 'idle',
        cropRegion: sameSize || state.cropRegion === null ? state.cropRegion : {
          ...state.cropRegion,
          x: state.cropRegion.x * sx,
          y: state.cropRegion.y * sy,
          width: state.cropRegion.width * sx,
          height: state.cropRegion.height * sy,
        },
        masks: sameSize ? state.masks : state.masks.map((mask) => ({
          ...mask,
          strokes: mask.strokes.map((stroke) => ({
            ...stroke,
            radius: stroke.radius * sx,
            points: stroke.points.map(scalePoint),
          })),
          gradient: mask.gradient === null ? null : {
            x1: mask.gradient.x1 * sx,
            y1: mask.gradient.y1 * sy,
            x2: mask.gradient.x2 * sx,
            y2: mask.gradient.y2 * sy,
          },
          radial: mask.radial === null ? null : {
            ...mask.radial,
            cx: mask.radial.cx * sx,
            cy: mask.radial.cy * sy,
            rx: mask.radial.rx * sx,
            ry: mask.radial.ry * sy,
          },
        })),
      }
    }
    case 'REPLACE_IMAGE':
      return {
        ...state,
        image: action.image,
        imageStatus: 'idle',
        imageDirty: true,
        nativeDenoised: action.nativeDenoised ?? state.nativeDenoised,
      }
    case 'SET_IMAGE_STATUS':
      return { ...state, imageStatus: action.status }
    case 'RENAME_IMAGE':
      return state.image === null
        ? state
        : { ...state, image: { ...state.image, fileName: action.fileName } }
    case 'CLEAR_IMAGE':
      return {
        ...state,
        image: null,
        imageStatus: 'idle',
        imageDirty: false,
        cropRegion: null,
        cropRatio: 'Original',
        cropOrientation: DEFAULT_CROP_ORIENTATION,
        adjustments: buildInitialAdjustments(),
        curves: buildDefaultCurves(),
        masks: [],
        activeMaskId: null,
        orientation: IDENTITY_ORIENTATION,
        geometry: IDENTITY_GEOMETRY,
        nativeDenoised: false,
      }
    case 'RESET_IMAGE':
      return {
        ...state,
        adjustments: buildInitialAdjustments(),
        curves: buildDefaultCurves(),
        cropRegion: null,
        cropRatio: 'Original',
        cropOrientation: DEFAULT_CROP_ORIENTATION,
        orientation: { ...IDENTITY_ORIENTATION },
        geometry: { ...IDENTITY_GEOMETRY },
        masks: [],
        activeMaskId: null,
        resetDialogOpen: false,
        imageDirty: false,
      }
    case 'RESET_ADJUSTEMENTS':
      return { ...state, adjustments: buildInitialAdjustments(), imageDirty: false }
    // Replace, do not accumulate: seeding from the default values is what
    // hace que el resultado coincida con la miniatura del panel de presets. El
    // crop, orientation, and masks are preserved — they are work on
    // *esta* foto, no parte de la receta.
    case 'APPLY_PRESET':
      return {
        ...state,
        adjustments: presetAdjustments(buildInitialAdjustments(), action.preset),
        curves: presetCurves(action.preset),
        imageDirty: true,
      }
    case 'SET_CROP':
      return { ...state, cropRegion: action.cropRegion, imageDirty: true}
    case 'CLEAR_CROP':
      return { ...state, cropRegion: null, imageDirty: false }
    case 'SET_CROP_RATIO':
      // Choosing a ratio with no active crop isn't a destructive change; the
      // dirty flag is owned by SET_CROP.
      return { ...state, cropRatio: action.ratio }
    case 'SET_CROP_ORIENTATION':
      // As with SET_CROP_RATIO: the swap is a constraint, not a change to
      // pixels; SET_CROP marks the image dirty when the crop is applied.
      return { ...state, cropOrientation: action.orientation }
    case 'OPEN_RESET_DIALOG':
      return { ...state, resetDialogOpen: true }
    case 'CLOSE_RESET_DIALOG':
      return { ...state, resetDialogOpen: false }
    case 'ADD_MASK':
      // Silently ignore once the cap is reached (the UI disables the control).
      if (state.masks.length >= MAX_MASKS) return state
      return {
        ...state,
        masks: [...state.masks, action.mask],
        activeMaskId: action.mask.id,
        imageDirty: true,
      }
    case 'REMOVE_MASK': {
      const masks = state.masks.filter((mask) => mask.id !== action.id)
      if (masks.length === state.masks.length) return state
      return {
        ...state,
        masks,
        // Clear the selection if the removed mask was the active one.
        activeMaskId: state.activeMaskId === action.id ? null : state.activeMaskId,
        imageDirty: true,
      }
    }
    case 'SET_ACTIVE_MASK':
      return { ...state, activeMaskId: action.id }
    case 'SET_MASK_ADJUSTMENT':
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          adjustments: { ...mask.adjustments, [action.key]: action.value },
        })),
        imageDirty: true,
      }
    case 'SET_MASK_INVERT':
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          invert: action.invert,
        })),
        imageDirty: true,
      }
    case 'RENAME_MASK':
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          name: action.name,
        })),
      }
    case 'ADD_BRUSH_STROKE':
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          strokes: [...mask.strokes, action.stroke],
          // Brush masks are generated entirely from strokes. AI masks keep
          // their segmentation version and use a separate key for refinements.
          version: mask.type === 'brush' ? mask.version + 1 : mask.version,
          refinementKey: mask.type === 'brush' ? mask.refinementKey : action.refinementKey,
        })),
        imageDirty: true,
      }
    case 'SET_MASK_GRADIENT':
      // Changes the pixels → bump version, like ADD_BRUSH_STROKE. (Not
      // SET_MASK_VERSION, which *fixes* a version for the async AI path.)
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          gradient: action.gradient,
          version: mask.version + 1,
        })),
        imageDirty: true,
      }
    case 'SET_MASK_VERSION':
      // Announces that a generated alpha is ready in the alpha cache under this
      // exact version. The caller picks the number so the cache entry and the
      // mask cannot disagree; the renderer only uploads when the two match.
      return {
        ...state,
        masks: updateMask(state.masks, action.id, (mask) => ({
          ...mask,
          version: action.version,
        })),
        imageDirty: true,
      }
    case 'SET_CROP_ORIENTATION':
      return { ...state, cropOrientation: action.orientation }
    default:
      return state
  }
}
