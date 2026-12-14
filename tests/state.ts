import { buildInitialAdjustments, type EditorStoreState } from '../src/editor/editorReducer'
import { buildDefaultCurves } from '../src/editor/curves'
import { IDENTITY_GEOMETRY } from '../src/editor/geometry'
import { IDENTITY_ORIENTATION } from '../src/editor/rotation'

export const state = (): EditorStoreState => ({
  adjustments: buildInitialAdjustments(), curves: buildDefaultCurves(),
  image: null, imageStatus: 'idle', imageDirty: false, nativeDenoised: false,
  cropRegion: null, cropRatio: 'Original', cropOrientation: 'landscape',
  resetDialogOpen: false, masks: [], activeMaskId: null,
  orientation: { ...IDENTITY_ORIENTATION }, geometry: { ...IDENTITY_GEOMETRY },
})
