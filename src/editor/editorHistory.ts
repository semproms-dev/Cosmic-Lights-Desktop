import { CHANNELS, buildDefaultCurves, type Curves } from "./curves";
import { buildInitialAdjustments, type EditorAction, editorReducer, type EditorStoreState } from "./editorReducer";
import { createId } from './createId';
import type { CropRegion } from "./image";
import type { BrushStroke, GradientLine, Mask } from "./masks";
import type { Orientation } from "./rotation";
import { IDENTITY_GEOMETRY, geometryEquals } from "./geometry";
import { usableSnapshot, type EditSnapshot } from "./sidecar";
import { planHistoryMerge, mergeValuesEqual, type MergeResolutions } from './historyMerge';
import type { RestoredHistory } from "./historyPersistence";
import {
  createHistoryEntry,
  createInitialHistoryEntry,
  describeHistoryDiff,
  summarizeHistoryChanges,
  type HistoryEntry,
  type HistorySlice,
} from "./historyDiff";



export const MAX_BRANCH_NAME_LENGTH = 80

export interface HistoryBranch {
  id: string
  /** Absent in older files; the UI falls back to the translated ordinal. */
  name?: string
  /** Stable ordinal; translated by the UI. */
  number: number
  entries: HistoryEntry[]
  /** Remember the cursor independently of the branch tip. */
  cursorId: string
}

export interface HistoryState {
  branches: HistoryBranch[]
  activeBranchId: string
  nextBranchNumber: number
  past: HistorySlice[]      // checkpoints confirmados, viejo → nuevo
  present: EditorStoreState // el estado completo y vivo (lo que se pinta)
  future: HistorySlice[]    // pila de rehacer
  checkpoint: HistorySlice  // el slice tal como estaba en el último COMMIT
  /**
   * Active branch timeline, oldest → newest, including the initial image.
   * It stays aligned with `past`/`future`: the current entry is always
   * `entries[past.length]`, so undo/redo only move that index.
   */
  entries: HistoryEntry[]
}

type HistoryAction =
  | EditorAction
  | { type: 'RESTORE_HISTORY'; history: RestoredHistory | null; preservePresent?: boolean }
  | { type: 'SWITCH_HISTORY_BRANCH'; id: string; entryId?: string }
  | { type: 'MERGE_HISTORY_BRANCH'; sourceBranchId: string; targetEntryId: string; sourceEntryId: string; resolutions: MergeResolutions }
  | { type: 'CREATE_HISTORY_BRANCH'; sourceBranchId: string; entryId: string }
  | { type: 'RENAME_HISTORY_BRANCH'; id: string; name: string }
  | { type: 'DELETE_HISTORY_BRANCH'; id: string }
  | { type: 'UNDO' }
  | { type: 'REDO' }
  | { type: 'COMMIT' }
  | { type: 'DELETE_HISTORY_ENTRY'; id: string }
  | { type: 'JUMP_TO_HISTORY'; id: string }


const sliceOf = (s: EditorStoreState): HistorySlice => ({
    adjustements: s.adjustments,
    cropRatio: s.cropRatio,
    cropOrientation: s.cropOrientation,
    cropRegion: s.cropRegion,
    curves: s.curves,
    masks: s.masks,
    orientation: s.orientation,
    geometry: s.geometry
});

export const editSnapshotOf = (s: EditorStoreState) => ({
  adjustments: s.adjustments,
  curves: s.curves,
  cropRegion: s.cropRegion,
  cropRatio: s.cropRatio,
  cropOrientation: s.cropOrientation,
  masks: s.masks,
  orientation: s.orientation,
  geometry: s.geometry,
});

const defaultCheckpoint = (): HistorySlice => ({
  adjustements: buildInitialAdjustments(),
  cropRatio: 'Original',
  cropOrientation: 'landscape',
  cropRegion: null,
  curves: buildDefaultCurves(),
  masks: [],
  orientation: { quarterTurns: 0, flipH: false, flipV: false, angleDeg: 0 },
  geometry: IDENTITY_GEOMETRY,
})

export const hasNonDefaultEdits = (s: EditorStoreState): boolean =>
  !sliceEquals(sliceOf(s), defaultCheckpoint())

/**
 * Same test as {@link hasNonDefaultEdits}, for a snapshot read from disk.
 *
 * Older versions could leave a sidecar behind after a reset. Treating that file
 * as "edited" would keep a default photo at the top of the edited sort forever,
 * so the persisted slice is compared against the very same defaults.
 */
export const snapshotHasNonDefaultEdits = (snapshot: EditSnapshot): boolean => {
  const slice: HistorySlice = {
    adjustements: snapshot.adjustments,
    cropRatio: snapshot.cropRatio,
    cropOrientation: snapshot.cropOrientation,
    cropRegion: snapshot.cropRegion,
    curves: snapshot.curves,
    masks: snapshot.masks,
    orientation: snapshot.orientation,
    geometry: snapshot.geometry,
  }
  return !sliceEquals(slice, defaultCheckpoint())
}

const regionEquals = (a: CropRegion | null, b: CropRegion | null): boolean =>
  a === b || // ambos null o misma ref
  (a !== null && b !== null &&
   a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

const recordEquals = (a: Record<string, number>, b: Record<string, number>): boolean => {
  const ka = Object.keys(a)
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k])
}

const curvesEqual = (a: Curves, b: Curves): boolean =>
  CHANNELS.every((ch) =>
    a[ch].length === b[ch].length &&
    a[ch].every((p, i) => p.x === b[ch][i].x && p.y === b[ch][i].y),
  )

const strokesEqual = (a: BrushStroke[], b: BrushStroke[]): boolean =>
  a.length === b.length &&
  a.every((s, i) => {
    const o = b[i]
    return (
      s.radius === o.radius &&
      s.hardness === o.hardness &&
      s.mode === o.mode &&
      s.points.length === o.points.length &&
      s.points.every((p, j) => p.x === o.points[j].x && p.y === o.points[j].y)
    )
  })

const gradientEquals = (a: GradientLine | null, b: GradientLine | null): boolean =>
  a === b || // covers null === null
  (a !== null && b !== null &&
   a.x1 === b.x1 && a.y1 === b.y1 && a.x2 === b.x2 && a.y2 === b.y2)

const maskEquals = (a: Mask, b: Mask): boolean =>
  a.id === b.id &&
  a.type === b.type &&
  a.name === b.name &&
  a.invert === b.invert &&
  a.version === b.version &&
  a.refinementKey === b.refinementKey &&
  recordEquals(a.adjustments, b.adjustments) &&
  strokesEqual(a.strokes, b.strokes) &&
  gradientEquals(a.gradient, b.gradient)

const masksEqual = (a: Mask[], b: Mask[]): boolean =>
  a.length === b.length && a.every((m, i) => maskEquals(m, b[i]))

const orientationEquals = (a: Orientation, b: Orientation): boolean =>
  a === b || // RESET_ORIENTATION reparte la misma ref (IDENTITY_ORIENTATION)
  (a.quarterTurns === b.quarterTurns &&
   a.flipH === b.flipH && a.flipV === b.flipV && a.angleDeg === b.angleDeg)

const sliceEquals = (a: HistorySlice, b: HistorySlice): boolean =>
  a.cropRatio === b.cropRatio &&
  a.cropOrientation === b.cropOrientation &&
  regionEquals(a.cropRegion, b.cropRegion) &&
  recordEquals(a.adjustements, b.adjustements) &&
  curvesEqual(a.curves, b.curves) &&
  masksEqual(a.masks, b.masks) &&
  orientationEquals(a.orientation, b.orientation) &&
  geometryEquals(a.geometry, b.geometry)

export const initHistory = (present: EditorStoreState): HistoryState => {
  const checkpoint = sliceOf(present)
  const initial = createInitialHistoryEntry(checkpoint)
  return {
    branches: [{ id: initial.id, number: 1, entries: [initial], cursorId: initial.id }],
    activeBranchId: initial.id,
    nextBranchNumber: 2,
    past: [],
    present,
    future: [],
    checkpoint,
    entries: [initial],
  }
}
export const canUndo = (s: HistoryState) => s.past.length > 0
export const canRedo = (s: HistoryState) => s.future.length > 0

/** The timeline entry matching the current checkpoint. */
export const activeHistoryEntry = (s: HistoryState): HistoryEntry =>
  s.entries[s.past.length] ?? s.entries[0]

/**
 * Recomputes an entry's labels after a neighbouring checkpoint was removed.
 * The snapshot and the entry id stay: only its diff against the new previous
 * checkpoint changes.
 */
const relabelEntry = (
  entry: HistoryEntry,
  previous: HistorySlice,
  next: HistorySlice,
): HistoryEntry => {
  const changes = describeHistoryDiff(previous, next)
  return { ...entry, ...(entry.merge || entry.labelKey === 'history.imageReset' ? {} : summarizeHistoryChanges(changes)), changes }
}

const mergeSlice = (s: EditorStoreState, slice: HistorySlice): EditorStoreState => ({
  ...s,
  imageDirty: !sliceEquals(slice, defaultCheckpoint()),
  adjustments: slice.adjustements,
  curves: slice.curves,
  cropRegion: slice.cropRegion,
  cropRatio: slice.cropRatio,
  cropOrientation: slice.cropOrientation,
  masks: slice.masks,
  orientation: slice.orientation,
  geometry: slice.geometry,
  // The restored mask set may not contain the currently-selected mask; drop a
  // dangling selection so the panel doesn't point at a mask that's gone.
  activeMaskId: slice.masks.some((m) => m.id === s.activeMaskId)
    ? s.activeMaskId
    : null,
})

export const hasPendingHistoryEdits = (state: HistoryState): boolean =>
  !mergeValuesEqual(sliceOf(state.present), state.checkpoint)

function appendCheckpoint(state: HistoryState, entry: HistoryEntry): HistoryState {
  const fork = state.future.length > 0
  return {
    ...state,
    activeBranchId: fork ? entry.id : state.activeBranchId,
    branches: fork ? [...state.branches, {
      id: entry.id,
      number: state.nextBranchNumber,
      entries: [],
      cursorId: entry.id,
    }] : state.branches,
    nextBranchNumber: fork ? state.nextBranchNumber + 1 : state.nextBranchNumber,
    past: [...state.past, state.checkpoint],
    future: [],
    checkpoint: entry.snapshot,
    entries: [...state.entries.slice(0, state.past.length + 1), entry],
  }
}

export const undoable = (reducer: typeof editorReducer) => {
  const reduce = (state: HistoryState, action: HistoryAction): HistoryState => {
    switch(action.type) {
      case 'CREATE_HISTORY_BRANCH': {
        // A branch points at an existing checkpoint. Creating it adds no edit
        // and must not consume the source's cursor or truncate its future.
        if (hasPendingHistoryEdits(state)) return state
        const source = state.branches.find((branch) => branch.id === action.sourceBranchId)
        const index = source?.entries.findIndex((entry) => entry.id === action.entryId) ?? -1
        if (!source || index < 0) return state
        const entries = source.entries.slice(0, index + 1)
        const checkpoint = entries[index].snapshot
        const branch: HistoryBranch = {
          id: createId(), number: state.nextBranchNumber, entries, cursorId: action.entryId,
        }
        return {
          ...state,
          branches: [...state.branches, branch],
          activeBranchId: branch.id,
          nextBranchNumber: state.nextBranchNumber + 1,
          entries,
          past: entries.slice(0, -1).map((entry) => entry.snapshot),
          future: [],
          checkpoint,
          present: mergeSlice(state.present, checkpoint),
        }
      }

      case 'RENAME_HISTORY_BRANCH': {
        const name = action.name.trim()
        const branch = state.branches.find((item) => item.id === action.id)
        if (!branch || !name || name.length > MAX_BRANCH_NAME_LENGTH || branch.name === name) return state
        return { ...state, branches: state.branches.map((item) => item.id === action.id ? { ...item, name } : item) }
      }

      case 'DELETE_HISTORY_BRANCH': {
        const index = state.branches.findIndex((branch) => branch.id === action.id)
        if (index < 0 || state.branches.length <= 1) return state
        const branches = state.branches.filter((branch) => branch.id !== action.id)
        if (action.id !== state.activeBranchId) return { ...state, branches }
        const replacement = branches[Math.max(0, index - 1)]
        return reduce({ ...state, branches }, { type: 'SWITCH_HISTORY_BRANCH', id: replacement.id })
      }

      case 'RESET_IMAGE': {
        if (!state.present.image) return state
        // Capture an unfinished edit before resetting so undo recovers it too.
        const committed = reduce(state, { type: 'COMMIT' })
        const present = reducer(committed.present, action)
        const snapshot = sliceOf(present)
        if (sliceEquals(snapshot, committed.checkpoint)) return { ...committed, present }
        const entry: HistoryEntry = {
          ...createHistoryEntry(snapshot, describeHistoryDiff(committed.checkpoint, snapshot)),
          kind: 'reset', labelKey: 'history.imageReset', labelParams: undefined,
        }
        return appendCheckpoint({ ...committed, present }, entry)
      }

      case 'RESTORE_HISTORY': {
        if (!action.history) return initHistory(state.present)
        const { branches: saved, activeBranchId } = action.history
        const image = state.present.image
        // Validate pixel-based edits against the decoded full frame for every
        // node, not only the current variant. Keep shared prefix objects shared.
        const sanitized = new Map<HistoryEntry, HistoryEntry>()
        const branches = saved.map((branch) => ({
          ...branch,
          entries: branch.entries.map((entry) => {
            let restored = sanitized.get(entry)
            if (!restored) {
              const snapshot = entry.snapshot
              const usable = image ? usableSnapshot({ ...snapshot, adjustments: snapshot.adjustements }, image.width, image.height) : null
              restored = { ...entry, snapshot: {
                ...snapshot,
                adjustements: { ...buildInitialAdjustments(), ...snapshot.adjustements },
                ...(usable ? { cropRegion: usable.cropRegion } : {}),
              } }
              sanitized.set(entry, restored)
            }
            return restored
          }),
        }))
        const branch = branches.find((item) => item.id === activeBranchId)!
        const index = branch.entries.findIndex((entry) => entry.id === branch.cursorId)
        const checkpoint = branch.entries[index].snapshot
        return {
          ...state, branches, activeBranchId, entries: branch.entries,
          nextBranchNumber: action.history.nextBranchNumber ?? Math.max(...branches.map((item) => item.number)) + 1,
          past: branch.entries.slice(0, index).map((entry) => entry.snapshot),
          future: branch.entries.slice(index + 1).map((entry) => entry.snapshot),
          checkpoint,
          present: action.preservePresent ? state.present : mergeSlice(state.present, checkpoint),
        }
      }

      case 'SWITCH_HISTORY_BRANCH': {
        if (action.id === state.activeBranchId && !action.entryId) return state
        const branch = state.branches.find((item) => item.id === action.id)
        if (!branch) return state
        const index = branch.entries.findIndex((entry) => entry.id === (action.entryId ?? branch.cursorId))
        if (index < 0) return state
        const checkpoints = branch.entries.map((entry) => entry.snapshot)
        const checkpoint = checkpoints[index]
        return {
          ...state,
          activeBranchId: branch.id,
          entries: branch.entries,
          past: checkpoints.slice(0, index),
          future: checkpoints.slice(index + 1),
          checkpoint,
          present: mergeSlice(state.present, checkpoint),
        }
      }

      case 'MERGE_HISTORY_BRANCH': {
        if (hasPendingHistoryEdits(state)) return state
        const plan = planHistoryMerge(state, action.sourceBranchId, action.resolutions)
        if (!plan || plan.alreadyMerged || plan.targetEntryId !== action.targetEntryId
          || plan.sourceEntryId !== action.sourceEntryId
          || plan.conflicts.some(({ id }) => action.resolutions[id] !== 'source' && action.resolutions[id] !== 'target')) return state
        const entry: HistoryEntry = {
          ...createHistoryEntry(plan.snapshot, describeHistoryDiff(state.checkpoint, plan.snapshot)),
          kind: 'merge', labelKey: plan.sourceName ? 'history.mergedNamed' : 'history.merged',
          labelParams: { number: plan.sourceNumber, name: plan.sourceName ?? '' },
          merge: { sourceBranchId: plan.sourceBranchId, sourceEntryId: plan.sourceEntryId, baseEntryId: plan.baseEntryId },
        }
        return appendCheckpoint({ ...state, present: mergeSlice(state.present, plan.snapshot) }, entry)
      }

      case 'COMMIT': {
        const current = sliceOf(state.present)
        if (sliceEquals(current, state.checkpoint)) return state // sin cambios → no-op
        // Option A: the commit does not know which gesture triggered it; it describes the diff
        // contra el checkpoint anterior y guarda esa entrada en la timeline.
        const entry = createHistoryEntry(current, describeHistoryDiff(state.checkpoint, current))
        return appendCheckpoint(state, entry)
      }
      
      case 'UNDO': {
        if(state.past.length === 0) return state;
        const previous = state.past[state.past.length - 1]
        return {
          ...state,
          past: state.past.slice(0, -1),
          future: [state.checkpoint, ...state.future],
          present: mergeSlice(state.present, previous), // solo el slice
          checkpoint: previous,
        }
      }

      case 'REDO': {
        if (state.future.length === 0) return state
        const next = state.future[0]
        return {
          ...state,
          past: [...state.past, state.checkpoint],
          future: state.future.slice(1),
          present: mergeSlice(state.present, next),
          checkpoint: next,
        }
      }

      case 'DELETE_HISTORY_ENTRY': {
        const index = state.entries.findIndex((entry) => entry.id === action.id)
        // The initial entry is the baseline every diff is measured against.
        if (index <= 0) return state

        const checkpoints = [...state.past, state.checkpoint, ...state.future]
        if (index >= checkpoints.length) return state
        const activeIndex = state.past.length

        if (index === activeIndex) {
          // Deleting the current step leaves no state to keep: the photo returns
          // to the previous checkpoint, exactly like undo, and the redo branch
          // becomes unreachable so it is dropped.
          const previous = checkpoints[index - 1]
          return {
            ...state,
            past: checkpoints.slice(0, index - 1),
            future: [],
            present: mergeSlice(state.present, previous),
            checkpoint: previous,
            entries: state.entries.slice(0, index),
          }
        }

        // Past and future steps are removed without touching the photo. The
        // next entry absorbs the gap, so its diff is recomputed from the
        // checkpoint that is now before it.
        const remaining = checkpoints.filter((_, i) => i !== index)
        const active = index < activeIndex ? activeIndex - 1 : activeIndex
        const entries = state.entries.filter((_, i) => i !== index)
        if (index < entries.length) {
          entries[index] = relabelEntry(entries[index], remaining[index - 1], remaining[index])
        }
        return {
          ...state,
          past: remaining.slice(0, active),
          future: remaining.slice(active + 1),
          checkpoint: remaining[active],
          entries,
        }
      }

      case 'JUMP_TO_HISTORY': {
        const index = state.entries.findIndex((entry) => entry.id === action.id)
        if (index < 0) return state
        const checkpoints = [...state.past, state.checkpoint, ...state.future]
        if (index >= checkpoints.length) return state
        // Jumping to the current step is a no-op: the photo is already there.
        if (index === state.past.length) return state

        const target = checkpoints[index]
        return {
          ...state,
          // Everything before the target is undoable again and everything after
          // it stays as redo, so a jump never destroys the timeline.
          past: checkpoints.slice(0, index),
          future: checkpoints.slice(index + 1),
          present: mergeSlice(state.present, target),
          checkpoint: target,
        }
      }

      case 'SET_IMAGE':
      case 'CLEAR_IMAGE': {
        const present = reducer(state.present, action);
        return initHistory(present);
      }

      default: {
        return { ...state, present: reducer(state.present, action)}
      }
    }
  }
  // Keep the active branch in sync after cursor moves and path-local deletes.
  // Inactive paths are immutable, including when they share an entry id.
  return (state: HistoryState, action: HistoryAction): HistoryState => {
    const next = reduce(state, action)
    if (next === state) return state
    const cursorId = activeHistoryEntry(next).id
    const branch = next.branches.find((item) => item.id === next.activeBranchId)!
    if (branch.entries === next.entries && branch.cursorId === cursorId) return next
    return {
      ...next,
      branches: next.branches.map((item) => item.id === next.activeBranchId
        ? { ...item, entries: next.entries, cursorId }
        : item),
    }
  }
}
