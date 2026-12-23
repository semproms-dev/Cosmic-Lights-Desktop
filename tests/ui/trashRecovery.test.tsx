import { screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { TrashPanel } from '../../src/navigation/panels/TrashPanel'
import { renderUi } from './render'

vi.mock('../../src/editor/editorContext', () => ({
  useEditorStatus: () => ({ trashCount: 1, refreshTrashCount: vi.fn() }),
}))
vi.mock('../../src/editor/photoLibrary', () => ({ photoThumbnail: vi.fn() }))
vi.mock('../../src/editor/trash', () => ({
  listTrashEntries: async () => [{ id: '1', originalName: 'photo.raw', originalPath: '/photos/photo.raw',
    storedPath: '/trash/1/photo.raw', deletedAtUnixMs: 1, rating: 5, tags: [], recoveryRequired: true }],
  emptyTrash: vi.fn(), notifyPhotoRestored: vi.fn(), permanentlyDeleteTrashEntry: vi.fn(),
  restoreTrashEntry: vi.fn(), trashErrorMessage: String,
}))

test('interrupted entries are visible and cannot be restored or deleted before recovery', async () => {
  renderUi(<TrashPanel opened bulkRequest={null} onBulkActionHandled={vi.fn()} onRestoreAll={vi.fn()} restoringAll={false} />)
  expect(await screen.findByText('photo.raw')).toBeVisible()
  expect(screen.getByText(/Esta entrada tiene una operación interrumpida/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Restaurar' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Eliminar: photo.raw' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Vaciar papelera' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Restaurar todo' })).toBeEnabled()
})
