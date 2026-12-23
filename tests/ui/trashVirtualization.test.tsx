import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { TrashPanel } from '../../src/navigation/panels/TrashPanel'
import type { TrashEntry } from '../../src/editor/trash'
import { renderUi } from './render'

const mocks = vi.hoisted(() => ({ list: vi.fn(), thumbnail: vi.fn(), restore: vi.fn(), restored: vi.fn() }))
vi.mock('../../src/editor/editorContext', () => ({
  useEditorStatus: () => ({ trashCount: 1000, refreshTrashCount: async () => {} }),
}))
vi.mock('../../src/editor/photoLibrary', () => ({ photoThumbnail: mocks.thumbnail }))
vi.mock('../../src/editor/trash', () => ({
  listTrashEntries: mocks.list, restoreTrashEntry: mocks.restore, notifyPhotoRestored: mocks.restored,
  emptyTrash: vi.fn(), permanentlyDeleteTrashEntry: vi.fn(), trashErrorMessage: String,
}))

const entries: TrashEntry[] = Array.from({ length: 1000 }, (_, i) => ({
  id: String(i), originalName: `${i}.raw`, originalPath: `/photos/${i}.raw`,
  storedPath: `/trash/${i}/${i}.raw`, deletedAtUnixMs: 1, rating: null, tags: [],
}))
let finish: (() => void)[] = []
const props = { bulkRequest: null, onBulkActionHandled: () => {}, onRestoreAll: () => {}, restoringAll: false }

beforeEach(() => {
  vi.clearAllMocks()
  finish = []
  mocks.list.mockResolvedValue(entries)
  mocks.thumbnail.mockImplementation((photo: { path: string }) => new Promise((resolve) => {
    finish.push(() => resolve(`preview:${photo.path}`))
  }))
})

test('mounts a row window and decodes only nearby thumbnails, even with 1000 photos', async () => {
  renderUi(<TrashPanel {...props} opened />)
  expect(await screen.findByText('0.raw')).toBeVisible()
  expect(screen.getAllByRole('listitem').length).toBeLessThan(30)
  expect(screen.queryByText('999.raw')).not.toBeInTheDocument()
  await waitFor(() => expect(mocks.thumbnail).toHaveBeenCalledTimes(4))
  expect(mocks.thumbnail.mock.calls.every(([, priority]) => priority === true)).toBe(true)
})

test('scrolls to distant rows, drops stale queued previews and restores the correct id', async () => {
  renderUi(<TrashPanel {...props} opened />)
  await screen.findByText('0.raw')
  await waitFor(() => expect(mocks.thumbnail).toHaveBeenCalledTimes(4))
  const viewport = document.querySelector<HTMLElement>('[data-trash-viewport]')!
  fireEvent.scroll(viewport, { target: { scrollTop: 200 * 332 } })
  expect(await screen.findByText('600.raw')).toBeVisible()
  expect(screen.queryByText('0.raw')).not.toBeInTheDocument()
  expect(screen.getAllByRole('listitem').length).toBeLessThan(30)
  await act(async () => { finish.splice(0).forEach((done) => done()) })
  await waitFor(() => expect(mocks.thumbnail).toHaveBeenCalledTimes(8))
  expect(mocks.thumbnail.mock.calls.slice(4).map(([photo]) => photo.path)).toEqual([
    '/trash/597/597.raw', '/trash/598/598.raw', '/trash/599/599.raw', '/trash/600/600.raw',
  ])
  mocks.restore.mockResolvedValue(entries[600])
  const card = document.querySelector<HTMLElement>('[data-trash-entry-id="600"]')!
  await userEvent.setup().click(within(card).getByRole('button', { name: 'Restaurar' }))
  await waitFor(() => expect(mocks.restore).toHaveBeenCalledWith('600'))
  await waitFor(() => expect(screen.queryByText('600.raw')).not.toBeInTheDocument())
  expect(mocks.restored).toHaveBeenCalledWith(entries[600])
})

test('does not continue the preview queue when the panel closes', async () => {
  const view = renderUi(<TrashPanel {...props} opened />)
  await screen.findByText('0.raw')
  await waitFor(() => expect(mocks.thumbnail).toHaveBeenCalledTimes(4))
  view.rerender(<TrashPanel {...props} opened={false} />)
  await act(async () => { finish.splice(0).forEach((done) => done()) })
  expect(mocks.thumbnail).toHaveBeenCalledTimes(4)
})
