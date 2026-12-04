import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { PhotoLibrary } from '../../src/editor/usePhotoLibrary'
import type { UserPresetsApi } from '../../src/editor/userPresets'
import { McpBridge } from '../../src/mcp/McpBridge'
import { validateCurvePoints } from '../../src/mcp/validation'

interface Request { id: number; method: string; params?: Record<string, unknown> }
const mocks = vi.hoisted(() => ({
  invoke: vi.fn().mockResolvedValue(undefined),
  listener: null as null | ((event: { payload: Request }) => Promise<void>),
  editor: {} as Record<string, unknown>,
  unlisten: vi.fn(),
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke, isTauri: () => true }))
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async (_event, handler) => {
  mocks.listener = handler
  return mocks.unlisten
}) }))
vi.mock('../../src/editor/editorContext', () => ({ useEditor: () => mocks.editor }))
vi.mock('../../src/editor/renderExport', () => ({ renderExportBlob: vi.fn() }))
vi.mock('../../src/editor/trash', () => ({}))
vi.mock('../../src/i18n', () => ({ default: { t: vi.fn() } }))

let photos: PhotoLibrary
beforeEach(() => {
  mocks.invoke.mockClear()
  mocks.listener = null
  mocks.editor = { closeWelcome: vi.fn(), setCurve: vi.fn(), commit: vi.fn(),
    denoiseImage: vi.fn(), cancelDenoise: vi.fn(), setAdjustment: vi.fn() }
  photos = { photos: [{ path: '/old/1.jpg' }], openPathChecked: vi.fn() } as unknown as PhotoLibrary
})
afterEach(cleanup)

async function mount() {
  const view = render(<McpBridge photos={photos} presets={{} as UserPresetsApi} />)
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('mcp_ready', { ready: true }))
  return view
}
async function call(method: string, params = {}, id = 1) {
  await act(async () => { await mocks.listener!({ payload: { id, method, params } }) })
  return mocks.invoke.mock.calls.find(([command, args]) => command === 'mcp_respond' && args.id === id)?.[1].result
}

test('opening a folder reports the new count and propagates failures', async () => {
  vi.mocked(photos.openPathChecked).mockResolvedValue(7)
  await mount()
  expect(await call('photos.open_folder', { path: '/new' })).toMatchObject({ ok: true, value: { photoCount: 7 } })
  vi.mocked(photos.openPathChecked).mockRejectedValue(new Error('Could not open folder'))
  expect(await call('photos.open_folder', { path: '/missing' }, 2)).toMatchObject({ ok: false, error: 'Could not open folder' })
})

test('invalid curves never reach the editor and valid curves commit once', async () => {
  await mount()
  for (const [index, points] of [[], [{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 255 }],
    [{ x: 255, y: 0 }, { x: 0, y: 255 }], [{ x: 0, y: 0 }, { x: 256, y: 255 }]].entries()) {
    expect((await call('curve.set', { channel: 'rgb', points }, index + 1)).ok).toBe(false)
  }
  expect(mocks.editor.setCurve).not.toHaveBeenCalled()
  const points = [{ x: 0, y: 0 }, { x: 128, y: 150 }, { x: 255, y: 255 }]
  expect((await call('curve.set', { channel: 'rgb', points }, 10)).ok).toBe(true)
  expect(mocks.editor.setCurve).toHaveBeenCalledWith('rgb', points)
  expect(mocks.editor.commit).toHaveBeenCalledOnce()
  expect(() => validateCurvePoints([{ x: 0, y: 0 }, { x: 255, y: NaN }])).toThrow()
})

test('cancel bypasses pending denoise while other edits stay queued', async () => {
  let finish!: () => void
  const pending = new Promise<string>((resolve) => { finish = () => resolve('cancelled') })
  vi.mocked(mocks.editor.denoiseImage as () => Promise<string>).mockReturnValue(pending)
  vi.mocked(mocks.editor.cancelDenoise as () => void).mockImplementation(finish)
  await mount()
  let denoise!: Promise<void>
  let edit!: Promise<void>
  act(() => {
    denoise = mocks.listener!({ payload: { id: 1, method: 'denoise.start' } })
    edit = mocks.listener!({ payload: { id: 2, method: 'edits.set', params: { adjustments: { exposure: 1 } } } })
  })
  await waitFor(() => expect(mocks.editor.denoiseImage).toHaveBeenCalledOnce())
  expect(mocks.editor.setAdjustment).not.toHaveBeenCalled()
  expect((await call('denoise.cancel', {}, 3)).ok).toBe(true)
  await act(async () => { await Promise.all([denoise, edit]) })
  expect(mocks.editor.setAdjustment).toHaveBeenCalledWith('exposure', 1)
})

test('a rejected request does not poison the edit queue, and cleanup marks it unavailable', async () => {
  const view = await mount()
  expect((await call('unknown')).ok).toBe(false)
  expect((await call('edits.set', { adjustments: { exposure: 2 } }, 2)).ok).toBe(true)
  view.unmount()
  expect(mocks.unlisten).toHaveBeenCalled()
  expect(mocks.invoke).toHaveBeenCalledWith('mcp_ready', { ready: false })
})
