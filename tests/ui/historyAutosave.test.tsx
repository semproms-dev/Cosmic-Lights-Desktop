import { act, fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { EditorProvider } from '../../src/editor/EditorProvider'
import { useEditor, type EditorState } from '../../src/editor/editorContext'
import { decodeImage } from '../../src/editor/decodeImage'
import { TopNavBar } from '../../src/navigation/elements/TopNavBar'
import type { PhotoLibrary } from '../../src/editor/usePhotoLibrary'
import { editSnapshotOf } from '../../src/editor/editorHistory'
import { state } from '../state'
import { renderUi } from './render'

const disk = vi.hoisted(() => new Map<string, string>())
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))
vi.mock('@tauri-apps/plugin-fs', () => ({
  exists: vi.fn(async (path: string) => disk.has(path)),
  readTextFile: vi.fn(async (path: string) => disk.get(path)!),
  writeTextFile: vi.fn(async (path: string, text: string) => { disk.set(path, text) }),
  rename: vi.fn(async (from: string, to: string) => { disk.set(to, disk.get(from)!); disk.delete(from) }),
  remove: vi.fn(async (path: string) => { disk.delete(path) }),
}))
vi.mock('../../src/editor/trash', () => ({ countTrashEntries: vi.fn(async () => 0) }))
vi.mock('../../src/editor/decodeImage', () => ({ decodeImage: vi.fn() }))
vi.mock('../../src/editor/photoLibrary', () => ({ quickFilePreview: vi.fn(async () => null) }))
vi.mock('../../src/editor/segmentation/TransformersSegmentationProvider', () => ({ TransformersSegmentationProvider: class {} }))

let editor!: EditorState
function Capture() { editor = useEditor(); return null }
async function open(path: string) {
  await act(async () => {
    await editor.loadImage(() => Promise.resolve(new File(['photo'], path)), undefined, undefined, { sidecarPath: path })
  })
}
async function flush() { await act(async () => { await editor.flushActivePhoto() }) }
function exposure(value: number) {
  act(() => { editor.setAdjustment('exposure', value); editor.commit() })
}

beforeEach(() => {
  disk.clear()
  vi.mocked(decodeImage).mockImplementation(async () => ({
    bitmap: { width: 800, height: 600, close: vi.fn() } as unknown as ImageBitmap,
    source: 'developed', metadata: null, noise: null, histogram: null,
  }))
})

test('switching photos and remounting the provider restores the complete branching history', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/one.jpg')
  exposure(10)
  exposure(20)
  act(() => { editor.undo() })
  exposure(30)
  const branchIds = editor.historyBranches.map((branch) => branch.id)
  await open('/two.jpg') // this flushes the previous photo, even before debounce
  expect(editor.historyBranches).toHaveLength(1)
  expect(disk.has('/one.jpg.cosmiclights')).toBe(true)
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/one.jpg')
  expect(editor.historyBranches.map((branch) => branch.id)).toEqual(branchIds)
  expect(editor.adjustments.exposure).toBe(30)
  act(() => { editor.switchHistoryBranch(branchIds[0]) })
  expect(editor.adjustments.exposure).toBe(10)
  expect(editor.canRedo).toBe(true)
  act(() => { editor.redo() })
  expect(editor.adjustments.exposure).toBe(20)
})

test('undoing to defaults and scanning the folder keeps the sidecar and its redo history', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/default.jpg')
  exposure(15)
  act(() => { editor.undo() })
  await flush()
  expect(editor.activePhotoEdited).toBe(false)
  await act(async () => { await editor.syncEditedPaths(['/default.jpg']) })
  expect(disk.has('/default.jpg.cosmiclights')).toBe(true)
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/default.jpg')
  expect(editor.adjustments.exposure).toBe(0)
  expect(editor.canRedo).toBe(true)
  act(() => { editor.redo() })
  expect(editor.adjustments.exposure).toBe(15)
})

test('cursor-only navigation is persisted even though it does not dispatch an editor action', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/cursor.jpg')
  exposure(10)
  exposure(20)
  act(() => { editor.undo() })
  await flush()
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/cursor.jpg')
  expect(editor.adjustments.exposure).toBe(10)
  expect(editor.canRedo).toBe(true)
  expect(editor.historyBranches).toHaveLength(1)
})

test('explicit merge and its second parent survive closing and reopening the photo', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/merge.jpg')
  exposure(10)
  const sourceId = editor.activeHistoryBranchId
  act(() => { editor.undo() })
  exposure(30)
  const plan = editor.previewHistoryMerge(sourceId)!
  act(() => { editor.mergeHistoryBranch(plan, { 'adjustment.exposure': 'source' }) })
  expect(editor.adjustments.exposure).toBe(10)
  const mergeId = editor.activeHistoryId
  await flush()
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/merge.jpg')
  expect(editor.activeHistoryId).toBe(mergeId)
  expect(editor.historyEntries[editor.historyEntries.length - 1]?.merge?.sourceEntryId).toBe(plan.sourceEntryId)
  expect(editor.previewHistoryMerge(sourceId)?.alreadyMerged).toBe(true)
  act(() => { editor.undo() })
  expect(editor.adjustments.exposure).toBe(30)
})


test('renaming a pristine image branch is persisted even without any edits', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/named.jpg')
  const id = editor.activeHistoryBranchId
  act(() => { editor.renameHistoryBranch(id, 'Punto de partida') })
  await flush()
  expect(disk.has('/named.jpg.cosmiclights')).toBe(true)
  expect(editor.activePhotoEdited).toBe(false)
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/named.jpg')
  expect(editor.historyBranches[0].name).toBe('Punto de partida')
})

test('deleting a branch persists and never resurrects it on reopening', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/deleted.jpg')
  exposure(10)
  act(() => { editor.undo() })
  exposure(20)
  act(() => { editor.deleteHistoryBranch(editor.activeHistoryBranchId) })
  expect(editor.historyBranches).toHaveLength(1)
  expect(editor.adjustments.exposure).toBe(0)
  await flush()
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/deleted.jpg')
  expect(editor.historyBranches).toHaveLength(1)
  expect(editor.canRedo).toBe(true)
  exposure(30)
  expect(editor.historyBranches.map((branch) => branch.number)).toEqual([1, 3])
})

function ToolbarCapture() {
  return <><Capture /><TopNavBar
    onOpenImage={() => {}} onOpenSettings={() => {}} onOpenAbout={() => {}}
    fullScreen={false} onToggleFullScreen={() => {}} menuPosition="left" navBarPosition="top"
    photoLibrary={{} as PhotoLibrary}
  /></>
}

test('TopNav resets a legacy edited image with no undo stack and the reset survives reopening', async () => {
  const snapshot = editSnapshotOf(state())
  snapshot.adjustments.exposure = 25
  disk.set('/legacy.jpg.cosmiclights', JSON.stringify({ app: 'CosmicLights', version: 1, snapshot }))
  const view = renderUi(<EditorProvider><ToolbarCapture /></EditorProvider>)
  await open('/legacy.jpg')
  expect(editor.canUndo).toBe(false)
  const reset = screen.getByRole('button', { name: 'Reiniciar imagen' })
  expect(reset).toBeEnabled()
  fireEvent.click(reset)
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer' }))
  expect(editor.adjustments.exposure).toBe(0)
  expect(reset).toBeDisabled()
  expect(editor.historyEntries[editor.historyEntries.length - 1].labelKey).toBe('history.imageReset')
  await flush()
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/legacy.jpg')
  expect(editor.adjustments.exposure).toBe(0)
  act(() => { editor.undo() })
  expect(editor.adjustments.exposure).toBe(25)
})


test('an explicitly created branch persists without edits and can later be merged', async () => {
  const view = renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/explicit.jpg')
  const sourceId = editor.activeHistoryBranchId
  const baseline = editor.activeHistoryId
  act(() => { editor.createHistoryBranch(sourceId, baseline) })
  const newId = editor.activeHistoryBranchId
  expect(newId).not.toBe(sourceId)
  expect(editor.historyEntries).toHaveLength(1)
  expect(editor.activePhotoEdited).toBe(false)
  await flush()
  view.unmount()
  renderUi(<EditorProvider><Capture /></EditorProvider>)
  await open('/explicit.jpg')
  expect(editor.activeHistoryBranchId).toBe(newId)
  expect(editor.historyBranches).toHaveLength(2)
  expect(editor.activeHistoryId).toBe(baseline)
  exposure(25)
  act(() => { editor.switchHistoryBranch(sourceId) })
  act(() => { editor.setAdjustment('contrast', 15); editor.commit() })
  act(() => { editor.switchHistoryBranch(newId) })
  const plan = editor.previewHistoryMerge(sourceId)!
  expect(plan.conflicts).toHaveLength(0)
  act(() => { editor.mergeHistoryBranch(plan, {}) })
  expect(editor.adjustments).toMatchObject({ exposure: 25, contrast: 15 })
  expect(editor.historyBranches).toHaveLength(2)
})
