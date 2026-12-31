/**
 * Human-readable description of what changed between two committed history
 * slices. This is the "Option A" of the session-history proposal: `COMMIT`
 * compares the previous checkpoint with the live slice and turns the difference
 * into labels, instead of every dispatch having to announce its own intent.
 *
 * Keeping it here — pure, with no reducer state — means it can be exercised on
 * its own and reused by the future History panel. The module deliberately does
 * not import `editorHistory.ts`: the dependency runs one way, from the reducer
 * to this file and to the types below.
 */

import {
  basicAdjustments,
  colorAdjustement,
  colorMixerAdjustment,
  detailsAdjustement,
  effectsAdjustement,
  gradingAdjustement,
  type SliderOption,
} from './adjustments'
import { buildDefaultCurves, CHANNELS, type Curves } from './curves'
import { IDENTITY_GEOMETRY, geometryEquals, type Geometry } from './geometry'
import type { CropRegion } from './image'
import type { GradientLine, Mask, RadialShape } from './masks'
import { IDENTITY_ORIENTATION, type Orientation } from './rotation'
import { buildInitialAdjustments } from './editorReducer'
import type { CropOrientation } from './editorReducer'
import { createId } from './createId'

/** The part of the editor store that undo/redo travels over. */
export interface HistorySlice {
  adjustements: Record<string, number>
  cropRatio: string
  cropOrientation: CropOrientation
  curves: Curves
  cropRegion: CropRegion | null
  masks: Mask[]
  orientation: Orientation
  geometry: Geometry
}

/** Broad category of a change, used to group/filter the future History panel. */
export type HistoryKind =
  | 'merge'
  | 'image'
  | 'adjustment'
  | 'curve'
  | 'crop'
  | 'mask'
  | 'orientation'
  | 'geometry'
  | 'preset'
  | 'reset'

/**
 * One readable change produced by a diff.
 *
 * `labelParams` holds plain values ready to interpolate (mask names, formatted
 * numbers, ratios…). `subjectKey`/`controlKey` are **translation keys**, not
 * text: the renderer translates them and passes the result as `subject`, so the
 * diff module never needs to know which locale is active.
 */
export interface HistoryChange {
  kind: HistoryKind
  /** i18n key of the message. */
  labelKey: string
  /** Values interpolated as-is. */
  labelParams?: Record<string, string | number>
  /** i18n key of the thing that changed (slider, curve channel, geometry control). */
  subjectKey?: string
  /** i18n key of the control inside the subject (hue, saturation, axis…). */
  controlKey?: string
}

/** A checkpoint in the session timeline, with the labels that describe how it happened. */
export interface HistoryEntry extends HistoryChange {
  id: string
  timestamp: number
  /** Second parent of an explicit merge; the normal parent is the previous step. */
  merge?: { sourceBranchId: string; sourceEntryId: string; baseEntryId: string }
  /** Everything that changed in the commit that produced this checkpoint. */
  changes: HistoryChange[]
  snapshot: HistorySlice
}

/** Threshold below which two slider values are considered equal after a drag. */
const EPSILON = 1e-6

/** How many adjustment changes a single commit may list before summarising. */
const MAX_LISTED_ADJUSTMENTS = 4

/** A commit that touches at least this many sliders *and* the curves is treated as a preset. */
const PRESET_ADJUSTMENT_THRESHOLD = 8

interface AdjustmentName {
  /** i18n key of the slider itself (`lateralNavBar.exposure`, …). */
  nameKey: string
  /** i18n key of the sub-control for wheels/axes (`lateralNavBar.hue`, …). */
  controlKey?: string
  /** Decimals used to format the value, derived from the slider's step. */
  decimals: number
}

const decimalsFor = (step: number): number => (step >= 1 ? 0 : step >= 0.1 ? 1 : 2)

const adjustmentNames = new Map<string, AdjustmentName>()

function registerSliders(options: readonly SliderOption[]): void {
  for (const option of options) {
    adjustmentNames.set(option.key, {
      nameKey: `lateralNavBar.${option.key}`,
      decimals: decimalsFor(option.step),
    })
  }
}

registerSliders(basicAdjustments)
registerSliders(colorAdjustement)
registerSliders(detailsAdjustement)
registerSliders(effectsAdjustement)

for (const option of gradingAdjustement) {
  adjustmentNames.set(option.hueKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.hue',
    decimals: 0,
  })
  adjustmentNames.set(option.satKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.saturation',
    decimals: 0,
  })
  adjustmentNames.set(option.lumKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.gradeLum',
    decimals: 0,
  })
}

for (const option of colorMixerAdjustment) {
  adjustmentNames.set(option.hueKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.mixHue',
    decimals: 0,
  })
  adjustmentNames.set(option.satKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.mixSat',
    decimals: 0,
  })
  adjustmentNames.set(option.lumKey, {
    nameKey: `lateralNavBar.${option.key}`,
    controlKey: 'lateralNavBar.mixLum',
    decimals: 0,
  })
}

/** `template` is not a slider, but it lives in the same flat adjustment map. */
adjustmentNames.set('template', { nameKey: 'history.template', decimals: 0 })

const DEFAULT_ADJUSTMENTS = buildInitialAdjustments()
const DEFAULT_CURVES = buildDefaultCurves()

const numberChanged = (a: number | undefined, b: number | undefined): boolean =>
  Math.abs((a ?? 0) - (b ?? 0)) > EPSILON

/** Keys whose value differs between two flat numeric maps. */
const changedNumberKeys = (a: Record<string, number>, b: Record<string, number>): string[] => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  const changed: string[] = []
  for (const key of keys) {
    if (numberChanged(a[key], b[key])) changed.push(key)
  }
  return changed
}

const isDefaultAdjustments = (values: Record<string, number>): boolean =>
  changedNumberKeys(values, DEFAULT_ADJUSTMENTS).length === 0

const formatNumber = (value: number, decimals: number): string => {
  if (value === 0) return '0'
  const fixed = value.toFixed(decimals)
  // `+0.50` reads worse than `+0.5`; only trim fractions, never the integer part.
  const rendered = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed
  return value > 0 ? `+${rendered}` : rendered
}

const formatAdjustment = (key: string, value: number | undefined): string => {
  const info = adjustmentNames.get(key)
  return formatNumber(value ?? 0, info?.decimals ?? 0)
}

export const adjustmentChange = (key: string, value: number | undefined): HistoryChange => {
  const info = adjustmentNames.get(key)
  return {
    kind: 'adjustment',
    labelKey: 'history.adjustment',
    subjectKey: info?.nameKey ?? 'history.adjustmentFallback',
    controlKey: info?.controlKey,
    labelParams: { value: formatAdjustment(key, value) },
  }
}

const channelEquals = (a: Curves[typeof CHANNELS[number]], b: Curves[typeof CHANNELS[number]]): boolean =>
  a.length === b.length &&
  a.every((point, index) => {
    const other = b[index]
    return point.x === other.x && point.y === other.y
  })

const curvesPointwiseEqual = (a: Curves, b: Curves): boolean =>
  CHANNELS.every((channel) => channelEquals(a[channel], b[channel]))

const isDefaultCurves = (curves: Curves): boolean => curvesPointwiseEqual(curves, DEFAULT_CURVES)

const regionEquals = (a: CropRegion | null, b: CropRegion | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.x === b.x &&
    a.y === b.y &&
    a.width === b.width &&
    a.height === b.height)

const orientationEquals = (a: Orientation, b: Orientation): boolean =>
  a === b ||
  (a.quarterTurns === b.quarterTurns &&
    a.flipH === b.flipH &&
    a.flipV === b.flipV &&
    a.angleDeg === b.angleDeg)

const isIdentityOrientation = (orientation: Orientation): boolean =>
  orientationEquals(orientation, IDENTITY_ORIENTATION)

const gradientEquals = (a: GradientLine | null, b: GradientLine | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.x1 === b.x1 &&
    a.y1 === b.y1 &&
    a.x2 === b.x2 &&
    a.y2 === b.y2)

const radialEquals = (a: RadialShape | null, b: RadialShape | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.cx === b.cx &&
    a.cy === b.cy &&
    a.rx === b.rx &&
    a.ry === b.ry &&
    a.rotation === b.rotation &&
    a.feather === b.feather)

const strokesEqual = (a: Mask['strokes'], b: Mask['strokes']): boolean =>
  a === b ||
  (a.length === b.length &&
    a.every((stroke, index) => {
      const other = b[index]
      return (
        stroke.radius === other.radius &&
        stroke.hardness === other.hardness &&
        stroke.mode === other.mode &&
        stroke.points.length === other.points.length &&
        stroke.points.every((point, pointIndex) => {
          const otherPoint = other.points[pointIndex]
          return point.x === otherPoint.x && point.y === otherPoint.y
        })
      )
    }))

/**
 * Compares the mask sets and describes additions, removals and per-mask edits.
 *
 * `version` is deliberately ignored: it only tracks cache invalidation for the
 * generated alpha, not a user edit. A version bump that arrives with a real
 * edit is covered by the stroke/gradient/radial checks; one that arrives alone
 * must not create a checkpoint label of its own.
 */
function maskChanges(prev: Mask[], next: Mask[]): HistoryChange[] {
  const changes: HistoryChange[] = []
  const previousById = new Map(prev.map((mask) => [mask.id, mask]))
  const nextById = new Map(next.map((mask) => [mask.id, mask]))

  for (const mask of next) {
    if (!previousById.has(mask.id)) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskAdded',
        labelParams: { name: mask.name },
      })
    }
  }

  for (const mask of prev) {
    if (!nextById.has(mask.id)) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskRemoved',
        labelParams: { name: mask.name },
      })
    }
  }

  for (const mask of next) {
    const previous = previousById.get(mask.id)
    if (previous === undefined) continue

    if (previous.name !== mask.name) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskRenamed',
        labelParams: { from: previous.name, to: mask.name },
      })
    }
    if (previous.invert !== mask.invert) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskInverted',
        labelParams: { name: mask.name },
      })
    }
    if (!strokesEqual(previous.strokes, mask.strokes)) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskBrush',
        labelParams: { name: mask.name },
      })
    }
    if (!gradientEquals(previous.gradient, mask.gradient)) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskGradient',
        labelParams: { name: mask.name },
      })
    }
    if (!radialEquals(previous.radial, mask.radial)) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskRadial',
        labelParams: { name: mask.name },
      })
    }
    if (previous.prompt !== mask.prompt) {
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskPrompt',
        labelParams: { name: mask.name },
      })
    }

    for (const key of changedNumberKeys(previous.adjustments, mask.adjustments)) {
      const info = adjustmentNames.get(key)
      changes.push({
        kind: 'mask',
        labelKey: 'history.maskAdjustment',
        subjectKey: info?.nameKey ?? 'history.adjustmentFallback',
        controlKey: info?.controlKey,
        labelParams: {
          name: mask.name,
          value: formatNumber(mask.adjustments[key] ?? 0, info?.decimals ?? 0),
        },
      })
    }
  }

  return changes
}

function orientationChanges(prev: Orientation, next: Orientation): HistoryChange[] {
  if (orientationEquals(prev, next)) return []

  if (isIdentityOrientation(next) && !isIdentityOrientation(prev)) {
    return [{ kind: 'orientation', labelKey: 'history.orientationReset' }]
  }

  const changes: HistoryChange[] = []
  // `turn()` keeps quarterTurns normalised to 0..3, so the modulo gives the
  // clockwise steps between two checkpoints, whatever they are.
  const turns = (next.quarterTurns - prev.quarterTurns + 4) % 4
  if (turns === 1) changes.push({ kind: 'orientation', labelKey: 'history.rotateCw' })
  else if (turns === 2) changes.push({ kind: 'orientation', labelKey: 'history.rotate180' })
  else if (turns === 3) changes.push({ kind: 'orientation', labelKey: 'history.rotateCcw' })

  if (prev.flipH !== next.flipH) {
    changes.push({
      kind: 'orientation',
      labelKey: next.flipH ? 'history.flipH' : 'history.unflipH',
    })
  }
  if (prev.flipV !== next.flipV) {
    changes.push({
      kind: 'orientation',
      labelKey: next.flipV ? 'history.flipV' : 'history.unflipV',
    })
  }
  if (prev.angleDeg !== next.angleDeg) {
    changes.push({
      kind: 'orientation',
      labelKey: 'history.straighten',
      labelParams: { angle: next.angleDeg.toFixed(1) },
    })
  }

  return changes
}

function geometryName(key: keyof Geometry): { nameKey: string; controlKey?: string } {
  switch (key) {
    case 'distortion':
      return { nameKey: 'masks.distortion' }
    case 'perspectiveV':
      return { nameKey: 'masks.perspective', controlKey: 'masks.axisVertical' }
    case 'perspectiveH':
      return { nameKey: 'masks.perspective', controlKey: 'masks.axisHorizontal' }
    case 'scaleX':
      return { nameKey: 'masks.transform', controlKey: 'masks.axisX' }
    case 'scaleY':
      return { nameKey: 'masks.transform', controlKey: 'masks.axisY' }
    case 'offsetX':
      return { nameKey: 'masks.offset', controlKey: 'masks.axisX' }
    case 'offsetY':
      return { nameKey: 'masks.offset', controlKey: 'masks.axisY' }
  }
}

function geometryChanges(prev: Geometry, next: Geometry): HistoryChange[] {
  if (geometryEquals(prev, next)) return []

  if (geometryEquals(next, IDENTITY_GEOMETRY)) {
    return [{ kind: 'geometry', labelKey: 'history.geometryReset' }]
  }

  const changes: HistoryChange[] = []
  const keys: (keyof Geometry)[] = [
    'distortion',
    'perspectiveV',
    'perspectiveH',
    'scaleX',
    'scaleY',
    'offsetX',
    'offsetY',
  ]
  for (const key of keys) {
    if (prev[key] === next[key]) continue
    changes.push({
      kind: 'geometry',
      labelKey: 'history.geometry',
      ...geometryName(key),
      labelParams: { value: formatNumber(next[key], 0) },
    })
  }
  return changes
}

const cropOrientationChange = (next: CropOrientation): HistoryChange =>
  next === 'landscape'
    ? { kind: 'crop', labelKey: 'history.cropLandscape' }
    : { kind: 'crop', labelKey: 'history.cropPortrait' }

/**
 * Builds the list of readable changes between the last checkpoint and the live
 * slice. The reducer already filters exact-equal slices, so an empty list here
 * only means every difference was non-semantic (a mask version bump, say); the
 * caller still records the checkpoint, labelled as a generic edit.
 */
export function describeHistoryDiff(prev: HistorySlice, next: HistorySlice): HistoryChange[] {
  const adjustmentKeys = changedNumberKeys(prev.adjustements, next.adjustements)
  const curvesChanged = !curvesPointwiseEqual(prev.curves, next.curves)
  const cropRegionChanged = !regionEquals(prev.cropRegion, next.cropRegion)
  const cropRatioChanged = prev.cropRatio !== next.cropRatio
  const cropOrientationChanged = prev.cropOrientation !== next.cropOrientation
  const masks = maskChanges(prev.masks, next.masks)
  const orientation = orientationChanges(prev.orientation, next.orientation)
  const geometry = geometryChanges(prev.geometry, next.geometry)

  const structuralChanges =
    cropRegionChanged || cropRatioChanged || cropOrientationChanged || masks.length > 0 ||
    orientation.length > 0 || geometry.length > 0

  if (adjustmentKeys.length === 0 && !curvesChanged && !structuralChanges) return []

  // A reset of the global develop that leaves crop/masks/lens alone is one
  // event, not thirty slider labels.
  if (
    adjustmentKeys.length > 0 &&
    isDefaultAdjustments(next.adjustements) &&
    (!curvesChanged || isDefaultCurves(next.curves)) &&
    !structuralChanges
  ) {
    return [{ kind: 'reset', labelKey: 'history.editsReset' }]
  }

  // `APPLY_PRESET` replaces the whole develop (every slider plus the curves)
  // and leaves the per-photo work alone. Paste can look similar, but it also
  // restores crop/masks/geometry, which the structural check above rejects.
  if (
    adjustmentKeys.length >= PRESET_ADJUSTMENT_THRESHOLD &&
    curvesChanged &&
    !structuralChanges
  ) {
    return [{ kind: 'preset', labelKey: 'history.presetApplied' }]
  }

  const changes: HistoryChange[] = []

  if (adjustmentKeys.length > 0) {
    if (isDefaultAdjustments(next.adjustements)) {
      changes.push({ kind: 'adjustment', labelKey: 'history.adjustmentsReset' })
    } else if (adjustmentKeys.length > MAX_LISTED_ADJUSTMENTS) {
      changes.push({
        kind: 'adjustment',
        labelKey: 'history.multipleAdjustments',
        labelParams: { count: adjustmentKeys.length },
      })
    } else {
      for (const key of adjustmentKeys) {
        changes.push(adjustmentChange(key, next.adjustements[key]))
      }
    }
  }

  if (curvesChanged) {
    if (isDefaultCurves(next.curves)) {
      changes.push({ kind: 'curve', labelKey: 'history.curvesReset' })
    } else {
      const channels = CHANNELS.filter(
        (channel) => !channelEquals(prev.curves[channel], next.curves[channel]),
      )
      if (channels.length === CHANNELS.length) {
        changes.push({ kind: 'curve', labelKey: 'history.curvesEdited' })
      } else {
        for (const channel of channels) {
          changes.push({
            kind: 'curve',
            labelKey: 'history.curve',
            subjectKey: `curves.${channel}`,
          })
        }
      }
    }
  }

  if (cropRegionChanged) {
    changes.push({
      kind: 'crop',
      labelKey:
        next.cropRegion === null
          ? 'history.cropRemoved'
          : prev.cropRegion === null
            ? 'history.cropApplied'
            : 'history.cropChanged',
    })
  }
  if (cropRatioChanged) {
    changes.push({
      kind: 'crop',
      labelKey: 'history.cropRatio',
      labelParams: { ratio: next.cropRatio },
    })
  }
  if (cropOrientationChanged) {
    changes.push(cropOrientationChange(next.cropOrientation))
  }

  changes.push(...masks)
  changes.push(...orientation)
  changes.push(...geometry)

  return changes
}

/**
 * Picks the label a single timeline row should show when a commit produced more
 * than one change. The full {@link HistoryEntry.changes} list stays available:
 * this is only the summary line.
 */
export function summarizeHistoryChanges(
  changes: HistoryChange[],
): Pick<HistoryChange, 'kind' | 'labelKey' | 'labelParams' | 'subjectKey' | 'controlKey'> {
  if (changes.length === 1) return changes[0]

  const kinds = new Set(changes.map((change) => change.kind))
  if (kinds.size === 1 && kinds.has('adjustment')) {
    return {
      kind: 'adjustment',
      labelKey: 'history.multipleAdjustments',
      labelParams: { count: changes.length },
    }
  }
  if (changes.length === 0) {
    return { kind: 'adjustment', labelKey: 'history.edited' }
  }
  return {
    kind: changes[0].kind,
    labelKey: 'history.severalChanges',
    labelParams: { count: changes.length },
  }
}

/** Wraps a snapshot and its diff into the entry the reducer stores. */
export function createHistoryEntry(snapshot: HistorySlice, changes: HistoryChange[]): HistoryEntry {
  return {
    ...summarizeHistoryChanges(changes),
    id: createId(),
    timestamp: Date.now(),
    changes,
    snapshot,
  }
}

function createBaselineEntry(snapshot: HistorySlice, labelKey: string): HistoryEntry {
  return {
    id: createId(),
    timestamp: Date.now(),
    kind: 'image',
    labelKey,
    changes: [],
    snapshot,
  }
}

/** The entry shown before the first edit: the photo exactly as it was opened. */
export function createInitialHistoryEntry(snapshot: HistorySlice): HistoryEntry {
  return createBaselineEntry(snapshot, 'history.initial')
}
