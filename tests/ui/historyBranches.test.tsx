import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { EditorProvider } from '../../src/editor/EditorProvider'
import { useEditor, type EditorState } from '../../src/editor/editorContext'
import { decodeImage } from '../../src/editor/decodeImage'
import { HistoryPastNotice } from '../../src/editor/HistoryPastNotice'
import { HistoryPanel } from '../../src/navigation/panels/HistoryPanel'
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
function Harness({ showHistory = true }: { showHistory?: boolean }) {
  editor = useEditor()
  return <><TopNavBar onOpenImage={() => {}} onOpenSettings={() => {}} onOpenAbout={() => {}}
    fullScreen={false} onToggleFullScreen={() => {}} menuPosition="left" navBarPosition="top" photoLibrary={{} as PhotoLibrary} />
    <HistoryPastNotice />{showHistory && <HistoryPanel />}</>
}
const mount = (showHistory = true) => renderUi(<EditorProvider><Harness showHistory={showHistory} /></EditorProvider>)
async function open(path = '/photo.jpg') {
  await act(async () => { await editor.loadImage(() => Promise.resolve(new File(['photo'], path)), undefined, undefined, { sidecarPath: path }) })
}
async function flush() { await act(async () => { await editor.flushActivePhoto() }) }
function exposure(value: number) { act(() => { editor.setAdjustment('exposure', value); editor.commit() }) }
function fork() { exposure(10); act(() => { editor.undo() }); exposure(30) }
function chooseSource() {
  fireEvent.click(screen.getByRole('button', { name: 'Fusionar variantes' }))
  fireEvent.click(screen.getByRole('combobox', { name: 'Variante de origen (último paso)' }))
  fireEvent.click(screen.getByRole('option', { name: 'Variante 1' }))
}
beforeEach(() => {
  disk.clear()
  vi.mocked(decodeImage).mockImplementation(async () => ({ bitmap: { width: 800, height: 600, close: vi.fn() } as unknown as ImageBitmap,
    source: 'developed', metadata: null, noise: null, histogram: null }))
})

test('creates a branch from any row without editing and restores both paths after reopening', async () => {
  const view = mount(); await open()
  exposure(10); exposure(20)
  const sourceId = editor.activeHistoryBranchId
  fireEvent.click(screen.getByRole('button', { name: 'Crear variante desde Exposición +10 · Variante 1' }))
  expect(editor.historyBranches).toHaveLength(2)
  expect(editor.historyEntries).toHaveLength(2)
  expect(editor.adjustments.exposure).toBe(10)
  const newId = editor.activeHistoryBranchId
  exposure(25)
  expect(editor.historyBranches).toHaveLength(2)
  expect(editor.historyBranches[0].entries[2].snapshot.adjustements.exposure).toBe(20)
  await flush(); view.unmount(); mount(); await open()
  expect(editor.activeHistoryBranchId).toBe(newId)
  expect(editor.adjustments.exposure).toBe(25)
  act(() => { editor.switchHistoryBranch(sourceId) })
  expect(editor.adjustments.exposure).toBe(20)
})

test('selecting a variant opens its tip; inspecting an earlier step keeps redo and warns before editing', async () => {
  mount(); await open(); exposure(10); exposure(20)
  act(() => { editor.undo() }); exposure(30)
  expect(screen.getByRole('list', { name: 'Árbol de cambios' }).querySelectorAll('[role="listitem"]')).toHaveLength(4)
  fireEvent.click(screen.getByRole('button', { name: 'Variante 1', pressed: false }))
  expect(editor.adjustments.exposure).toBe(20)
  expect(editor.canRedo).toBe(false)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Exposición +10 · Variante 1' }))
  expect(editor.adjustments.exposure).toBe(10)
  expect(editor.canRedo).toBe(true)
  expect(screen.getByRole('status')).toHaveTextContent('Si modificas la imagen, se creará otra variante.')
})

test('renames from the menu and persists a named pristine variant', async () => {
  const view = mount(); await open()
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 1' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Renombrar variante' }))
  fireEvent.change(screen.getByRole('textbox', { name: 'Nombre de la variante' }), { target: { value: '  Cielo suave  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar nombre' }))
  expect(screen.getByRole('button', { name: 'Cielo suave', pressed: true })).toBeInTheDocument()
  expect(editor.activePhotoEdited).toBe(false)
  await flush(); view.unmount(); mount(); await open()
  expect(editor.historyBranches[0].name).toBe('Cielo suave')
})

test('deletes the active branch after confirmation, selecting a remaining tip and protecting the last variant', async () => {
  const view = mount(); await open(); fork()
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 2' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar variante' }))
  expect(editor.historyBranches).toHaveLength(2)
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar variante' }))
  expect(editor.adjustments.exposure).toBe(10)
  expect(editor.canRedo).toBe(false)
  expect(screen.getByRole('button', { name: 'Fusionar variantes' })).toBeDisabled()
  await flush(); view.unmount(); mount(); await open()
  expect(editor.historyBranches).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 1' }))
  expect(screen.getByRole('menuitem', { name: 'Eliminar variante' })).toBeDisabled()
})

test('resolves merge conflicts explicitly, draws the second parent and persists it', async () => {
  const view = mount(); await open(); fork()
  const sourceId = editor.historyBranches[0].id
  chooseSource()
  const apply = screen.getByRole('button', { name: 'Aplicar fusión' })
  expect(apply).toBeDisabled()
  expect(within(screen.getByRole('radiogroup', { name: 'Exposición' })).getByText('Exposición +10')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('radio', { name: 'Usar el valor del origen' }))
  fireEvent.click(apply)
  expect(editor.adjustments.exposure).toBe(10)
  expect(screen.getByTestId('history-connections').querySelectorAll('[data-merge]')).toHaveLength(1)
  await flush(); view.unmount(); mount(); await open()
  expect(editor.previewHistoryMerge(sourceId)!.alreadyMerged).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
  expect(editor.adjustments.exposure).toBe(30)
})

test('merges independent changes after creating a branch with no unique steps', async () => {
  const view = mount(); await open()
  const sourceId = editor.activeHistoryBranchId
  fireEvent.click(screen.getByRole('button', { name: 'Crear variante desde Imagen cargada · Variante 1' }))
  const targetId = editor.activeHistoryBranchId
  expect(editor.historyEntries).toHaveLength(1)
  await flush(); view.unmount(); mount(); await open()
  expect(editor.historyBranches).toHaveLength(2)
  exposure(25)
  act(() => { editor.switchHistoryBranch(sourceId) })
  act(() => { editor.setAdjustment('contrast', 15); editor.commit() })
  act(() => { editor.switchHistoryBranch(targetId) })
  chooseSource()
  expect(screen.getByText('Los cambios son compatibles. Se combinarán automáticamente.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar fusión' }))
  expect(editor.adjustments).toMatchObject({ exposure: 25, contrast: 15 })
})

test('TopNav resets a legacy edit and keeps history cleared after reopening', async () => {
  const snapshot = editSnapshotOf(state()); snapshot.adjustments.exposure = 25
  disk.set('/legacy.jpg.cosmiclights', JSON.stringify({ app: 'CosmicLights', version: 1, snapshot }))
  const view = mount(); await open('/legacy.jpg')
  expect(editor.canUndo).toBe(false)
  const reset = screen.getByRole('button', { name: 'Reiniciar imagen' })
  expect(reset).toBeEnabled(); fireEvent.click(reset)
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer' }))
  expect(editor.adjustments.exposure).toBe(0)
  expect(reset).toBeDisabled()
  await flush(); view.unmount(); mount(); await open('/legacy.jpg')
  expect(editor.adjustments.exposure).toBe(0)
  expect(editor.canUndo).toBe(false)
  expect(editor.canRedo).toBe(false)
  expect(editor.historyEntries).toHaveLength(1)
  expect(editor.historyBranches).toHaveLength(1)
})

test('folder scanning retains default active edits with useful redo history', async () => {
  const view = mount(); await open(); exposure(15)
  act(() => { editor.undo() }); await flush()
  await act(async () => { await editor.syncEditedPaths(['/photo.jpg']) })
  expect(disk.has('/photo.jpg.cosmiclights')).toBe(true)
  expect(editor.activePhotoEdited).toBe(false)
  view.unmount(); mount(); await open()
  expect(editor.canRedo).toBe(true)
})

test('reopened unedited image can reset saved history even when image reset is disabled', async () => {
  const view = mount(); await open(); exposure(15)
  act(() => { editor.undo() }); await flush()
  view.unmount(); const reopened = mount(); await open()
  expect(editor.canResetImage).toBe(false)
  expect(editor.canRedo).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Borrar historial' }))
  const dialog = screen.getByRole('dialog', { name: 'Borrar historial' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Borrar historial' }))
  expect(editor.adjustments.exposure).toBe(0)
  expect(editor.historyEntries).toHaveLength(1)
  expect(editor.canRedo).toBe(false)
  expect(screen.getByRole('button', { name: 'Borrar historial' })).toBeDisabled()
  await flush(); reopened.unmount(); mount(); await open()
  expect(editor.historyEntries).toHaveLength(1)
  expect(editor.historyBranches).toHaveLength(1)
  expect(editor.canRedo).toBe(false)
})


test('saved edits enable image reset on reopening with or without undo history', async () => {
  const view = mount(); await open(); exposure(25); await flush()
  view.unmount(); const reopened = mount(); await open()
  expect(editor.adjustments.exposure).toBe(25)
  expect(screen.getByRole('button', { name: 'Reiniciar imagen' })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: 'Borrar historial' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Borrar historial' })).getByRole('button', { name: 'Borrar historial' }))
  await flush(); reopened.unmount(); mount(); await open()
  expect(editor.canUndo).toBe(false)
  expect(editor.adjustments.exposure).toBe(25)
  const reset = screen.getByRole('button', { name: 'Reiniciar imagen' })
  expect(reset).toBeEnabled()
  fireEvent.click(reset)
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer' }))
  expect(editor.adjustments.exposure).toBe(0)
  expect(reset).toBeDisabled()
})

test('deleting a past step immediately updates the live adjustments and persists them', async () => {
  const view = mount(); await open(); exposure(20)
  act(() => { editor.setAdjustment('contrast', 15); editor.commit() })
  const row = screen.getByRole('button', { name: 'Exposición +20 · Variante 1' }).closest('[role="listitem"]')!
  fireEvent.click(within(row as HTMLElement).getByRole('button', { name: 'Eliminar paso' }))
  expect(editor.adjustments).toMatchObject({ exposure: 0, contrast: 15 })
  await flush(); view.unmount(); mount(); await open()
  expect(editor.adjustments).toMatchObject({ exposure: 0, contrast: 15 })
})

test('editing a past step creates a variant and preserves the original future; returning continues the original', async () => {
  mount(); await open(); exposure(10); exposure(20)
  const originalId = editor.activeHistoryBranchId
  const originalTip = editor.activeHistoryId
  fireEvent.click(screen.getByRole('button', { name: 'Exposición +10 · Variante 1' }))
  expect(screen.getByRole('status')).toHaveTextContent('Los pasos posteriores de la variante actual se conservarán.')
  exposure(15)
  expect(editor.historyBranches).toHaveLength(2)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  expect(editor.historyBranches[0].entries[2].id).toBe(originalTip)
  const experiment = editor.historyBranches[1]
  fireEvent.click(screen.getByRole('button', { name: 'Variante 1', pressed: false }))
  expect(editor.adjustments.exposure).toBe(20)
  exposure(25)
  expect(editor.activeHistoryBranchId).toBe(originalId)
  expect(editor.historyBranches).toHaveLength(2)
  expect(editor.historyBranches[1]).toBe(experiment)
})

test('clicking the active variant name or the notice button returns to the latest state without adding history', async () => {
  mount(); await open(); exposure(10); exposure(20)
  fireEvent.click(screen.getByRole('button', { name: 'Exposición +10 · Variante 1' }))
  expect(screen.getByRole('status')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Variante 1', pressed: true }))
  expect(editor.adjustments.exposure).toBe(20)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Exposición +10 · Variante 1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Volver al último estado' }))
  expect(editor.adjustments.exposure).toBe(20)
  expect(editor.historyBranches).toHaveLength(1)
  expect(editor.historyEntries).toHaveLength(3)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('undo warns outside the History panel and its action returns to the active tip', async () => {
  mount(false); await open(); exposure(10); exposure(20)
  fireEvent.click(screen.getByRole('button', { name: 'Deshacer' }))
  expect(editor.adjustments.exposure).toBe(10)
  expect(screen.queryByRole('heading', { name: 'Historial' })).not.toBeInTheDocument()
  expect(screen.getByRole('status')).toHaveTextContent('Estás viendo un paso anterior')
  fireEvent.click(screen.getByRole('button', { name: 'Volver al último estado' }))
  expect(editor.adjustments.exposure).toBe(20)
  expect(screen.queryByRole('status')).not.toBeInTheDocument()
})

test('attempting a sixth variant displays a warning and keeps five variants', async () => {
  mount(); await open()
  for (let i = 1; i < 5; i++) act(() => { editor.createHistoryBranch(editor.activeHistoryBranchId, editor.activeHistoryId) })
  act(() => { editor.createHistoryBranch(editor.activeHistoryBranchId, editor.activeHistoryId) })
  expect(editor.historyBranches).toHaveLength(5)
  expect(screen.getByRole('dialog', { name: 'Límite de variantes alcanzado' })).toBeInTheDocument()
  expect(screen.getByText(/Puedes tener un máximo de 5 variantes/)).toBeInTheDocument()
})
