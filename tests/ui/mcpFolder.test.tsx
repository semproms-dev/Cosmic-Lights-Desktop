import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { usePhotoLibrary } from '../../src/editor/usePhotoLibrary'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), readDir: vi.fn(),
  editor: { loadImage: vi.fn().mockResolvedValue(undefined), syncEditedPaths: vi.fn(),
    flushActivePhoto: vi.fn(), activePhotoPath: null },
}))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke, isTauri: () => true }))
vi.mock('@tauri-apps/api/path', () => ({
  basename: async (path: string) => path.split('/').pop(),
  join: async (...paths: string[]) => paths.join('/'),
  homeDir: async () => '/home/test', pictureDir: async () => '/photos',
}))
vi.mock('@tauri-apps/plugin-fs', () => ({ readDir: mocks.readDir }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: vi.fn() }))
vi.mock('../../src/editor/editorContext', () => ({ useEditorStatus: () => mocks.editor }))
vi.mock('../../src/editor/photoLibrary', () => ({ photoPreviewBitmap: vi.fn(), readPhotoFile: vi.fn() }))
vi.mock('../../src/editor/trash', () => ({ PHOTO_RESTORED_EVENT: 'restore', PHOTOS_RESTORED_EVENT: 'restores' }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

beforeEach(() => {
  localStorage.clear()
  mocks.invoke.mockReset().mockResolvedValue(undefined)
  mocks.readDir.mockReset().mockResolvedValue([])
})
afterEach(cleanup)

test('checked folder navigation rejects filesystem errors and preserves UI error reporting', async () => {
  mocks.readDir.mockRejectedValue(new Error('not found'))
  const { result } = renderHook(() => usePhotoLibrary())
  await act(async () => {
    await expect(result.current.openPathChecked('/missing')).rejects.toThrow('Could not open folder')
  })
  expect(result.current.errorKey).toBe('folderNav.loadError')
})

test('checked folder navigation returns the new inventory size instead of stale React state', async () => {
  mocks.readDir.mockResolvedValue([
    { name: 'one.JPG', isFile: true }, { name: 'two.CR3', isFile: true },
    { name: 'notes.txt', isFile: true }, { name: 'folder', isDirectory: true },
  ])
  const { result } = renderHook(() => usePhotoLibrary())
  await act(async () => {
    expect(await result.current.openPathChecked('/photos')).toBe(2)
  })
  expect(result.current.photos).toHaveLength(2)
  mocks.readDir.mockResolvedValue([])
  await act(async () => { expect(await result.current.openPathChecked('/empty')).toBe(0) })
})

test('checked folder navigation rejects paths blocked by the browser without granting access', async () => {
  const { result } = renderHook(() => usePhotoLibrary())
  await act(async () => { await expect(result.current.openPathChecked('/proc')).rejects.toThrow() })
  expect(mocks.invoke).not.toHaveBeenCalled()
})
