import { useState, type ReactNode } from 'react'
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { EditorRuntime } from '../../src/EditorRuntime'
import { useEditor, type EditorState } from '../../src/editor/editorContext'
import { renderUi } from './render'

const mocks = vi.hoisted(() => ({
  library: { folderPath: null, folderName: null, photos: [], selectedIndex: -1, loading: false,
    runAction: vi.fn(async () => {}), resumeLastSession: vi.fn(async () => {}), openPath: vi.fn(async () => {}) },
  explorer: { path: '/photos', openLocation: vi.fn(async () => {}), openPath: vi.fn(async () => {}) },
}))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke: vi.fn() }))
vi.mock('../../src/components/AnimatedContextMenuProvider', () => ({ ContextMenuProvider: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('mantine-contextmenu', () => ({ useContextMenu: () => ({ showContextMenu: () => () => {} }) }))
vi.mock('../../src/editor/photoActions', () => ({ PhotoActionsProvider: ({ children }: { children: ReactNode }) => <>{children}</> }))
vi.mock('../../src/editor/usePhotoLibrary', () => ({ usePhotoLibrary: () => mocks.library }))
vi.mock('../../src/editor/useFileExplorer', () => ({ useFileExplorer: () => mocks.explorer }))
vi.mock('../../src/editor/userPresets', () => ({ useUserPresets: () => ({}) }))
vi.mock('../../src/editor/trash', () => ({ countTrashEntries: vi.fn(async () => 0), notifyPhotosRestored: vi.fn(), restoreTrashBatch: vi.fn(async () => []), trashErrorMessage: String }))
vi.mock('../../src/mcp/McpBridge', () => ({ McpBridge: () => null }))
vi.mock('../../src/navigation/elements/useFullscreen', () => ({ useFullscreen: () => ({ fullscreen: false, toggle: vi.fn() }) }))
vi.mock('../../src/navigation/elements/PhotoStrip', () => ({ PhotoStrip: () => null }))
vi.mock('../../src/navigation/elements/PathBar', () => ({ PathBar: () => null }))
vi.mock('../../src/navigation/elements/FileExplorer', () => ({ FileExplorer: ({ onClose }: { onClose: () => void }) =>
  <div data-testid="explorer"><button onClick={onClose}>Cerrar explorador de prueba</button></div> }))
vi.mock('../../src/navigation/panels/TrashPanel', () => ({ TrashPanel: () => null }))
vi.mock('../../src/components/modals/ImportModalPictures', () => ({ ImportModalPictures: () => null }))
vi.mock('../../src/components/modals/UserGuide.modal', () => ({ UserGuideModal: () => null }))
vi.mock('../../src/editor/segmentation/TransformersSegmentationProvider', () => ({ TransformersSegmentationProvider: class {} }))
vi.mock('../../src/editor/photoLibrary', () => ({ quickFilePreview: vi.fn(async () => null) }))
vi.mock('../../src/editor/decodeImage', () => ({ decodeImage: vi.fn(async () => ({
  bitmap: { width: 800, height: 600, close: vi.fn() }, source: 'developed', metadata: null, noise: null, histogram: null,
})) }))
let editor!: EditorState
vi.mock('../../src/components/canvas/Canvas', () => ({ Canvas: function CaptureCanvas() {
  editor = useEditor()
  return <div data-testid="canvas" />
} }))
vi.mock('../../src/navigation/panels/AdjustmentsPanel', () => ({ AdjustmentsPanel: function TestAdjustments() {
  const state = useEditor()
  const [count, setCount] = useState(0)
  return <section>
    <output data-testid="tool-state">{count}</output>
    <button onClick={() => {
      setCount((c) => c + 1)
      state.setAdjustment('exposure', state.adjustments.exposure + 1)
      state.commit()
    }}>Cambiar exposición de prueba</button>
  </section>
} }))
vi.mock('../../src/navigation/panels/MaskPanel', () => ({ MasksPanel: () => <div data-testid="masks-tool" /> }))

beforeEach(() => { vi.clearAllMocks() })
async function mount() {
  renderUi(<EditorRuntime startupAction="empty" />)
  await screen.findByRole('button', { name: 'Cambiar exposición de prueba' })
  await act(async () => { await editor.loadImage(() => Promise.resolve(new File(['photo'], 'photo.jpg'))) })
}
const openHistory = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Historial' }))
  return screen.findByRole('complementary', { name: 'Historial' })
}

// React's animation event feature detection falls back to WebKit in JSDOM.
function finishAnimation(panel: HTMLElement) {
  fireEvent.animationEnd(panel)
  fireEvent(panel, new Event('webkitAnimationEnd', { bubbles: true }))
}

test('History replaces Explorer without closing the editing tool and accumulates its changes live', async () => {
  await mount()
  expect(screen.getByTestId('explorer')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar exposición de prueba' }))
  const dock = await openHistory()
  expect(await within(dock).findByRole('heading', { name: 'Historial' })).toBeInTheDocument()
  expect(screen.queryByTestId('explorer')).not.toBeInTheDocument()
  expect(screen.getByTestId('tool-state')).toHaveTextContent('1')
  expect(screen.getByRole('button', { name: 'Historial', pressed: true })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Explorador de archivos', pressed: false })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cambiar exposición de prueba' }))
  expect(within(dock).getByText('Exposición +2')).toBeInTheDocument()
  expect(screen.getByTestId('tool-state')).toHaveTextContent('2')
  expect(screen.getAllByRole('complementary')).toHaveLength(2)
})

test('Explorer replaces History, and selecting another editing tool leaves the dock open', async () => {
  await mount()
  const dock = await openHistory()
  await within(dock).findByRole('heading', { name: 'Historial' })
  fireEvent.click(screen.getByRole('button', { name: 'Máscaras' }))
  expect(await screen.findByTestId('masks-tool')).toBeInTheDocument()
  expect(screen.getByRole('complementary', { name: 'Historial' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Explorador de archivos' }))
  expect(screen.getByTestId('explorer')).toBeInTheDocument()
  expect(screen.queryByRole('complementary', { name: 'Historial' })).not.toBeInTheDocument()
  expect(screen.getByTestId('masks-tool')).toBeInTheDocument()
})

test('dock close controls and rapid switching never close the tool or mount both dock panels', async () => {
  await mount()
  const dock = await openHistory()
  await within(dock).findByRole('heading', { name: 'Historial' })
  fireEvent.click(within(dock).getByRole('button', { name: 'Cerrar historial' }))
  expect(dock).toHaveClass('adjustments-panel-shell-closing')
  fireEvent.click(screen.getByRole('button', { name: 'Explorador de archivos' }))
  expect(screen.getByTestId('explorer')).toBeInTheDocument()
  const explorerDock = screen.getByRole('complementary', { name: 'Explorador de archivos' })
  expect(explorerDock).not.toHaveClass('adjustments-panel-shell-closing')
  finishAnimation(explorerDock)
  expect(screen.getByTestId('explorer')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cerrar explorador de prueba' }))
  finishAnimation(explorerDock)
  expect(screen.queryByTestId('explorer')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Cambiar exposición de prueba' })).toBeInTheDocument()
  const reopened = await openHistory()
  fireEvent.click(screen.getByRole('button', { name: 'Historial' }))
  finishAnimation(reopened)
  expect(screen.queryByRole('complementary', { name: 'Historial' })).not.toBeInTheDocument()
})

test('History uses the configured Explorer side and the keyboard shortcuts toggle the same dock', async () => {
  await mount()
  fireEvent.keyDown(document.body, { key: 'F10', altKey: true, shiftKey: true })
  const dock = await screen.findByRole('complementary', { name: 'Historial' })
  await within(dock).findByRole('heading', { name: 'Historial' })
  fireEvent.click(within(dock).getByRole('button', { name: 'Derecha' }))
  expect(dock).toHaveClass('adjustments-panel-shell-right')
  expect(dock.style.order).toBe('2')
  fireEvent.keyDown(document.body, { key: 'F12', altKey: true, shiftKey: true })
  expect(screen.getByRole('complementary', { name: 'Explorador de archivos' })).toHaveClass('adjustments-panel-shell-right')
  expect(screen.queryByRole('complementary', { name: 'Historial' })).not.toBeInTheDocument()
})
