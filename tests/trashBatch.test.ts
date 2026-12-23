import { afterEach, describe, expect, it, vi } from 'vitest'
import { moveTrashBatch, restoreTrashBatch, restoreTrashEntry, trashErrorMessage, type TrashEntry, type RestoreTrashResult, type MoveTrashProgress, type MoveTrashResult } from '../src/editor/trash'

import { testMetrics } from './trashMetricsFixture'
import { clearTrashBenchmarks, DEFAULT_TRASH_WORKERS, getTrashBenchmarks } from '../src/editor/trashBenchmarks'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: mocks.invoke,
  isTauri: () => true,
  Channel: class {
    onmessage: (progress: MoveTrashProgress) => void = () => {}
  },
}))

afterEach(() => { vi.resetAllMocks(); clearTrashBenchmarks() })

describe('moveTrashBatch', () => {
  it('sends one complete batch and accounts for recovery cases in UI progress', async () => {
    const items = [
      { photoPath: '/photos/one.raw', rating: 4, tags: ['sky'] },
      { photoPath: '/photos/two.raw', rating: null, tags: [] },
    ]
    const results: MoveTrashResult[] = [
      { status: 'succeeded', photoPath: items[0].photoPath },
      { status: 'needsRecovery', photoPath: items[1].photoPath, message: 'cleanup failed' },
    ]
    let channel: { onmessage: (progress: MoveTrashProgress) => void }
    mocks.invoke.mockImplementation(async (_command, args) => {
      channel = args.onProgress
      channel.onmessage({ completed: 1, total: 2, succeeded: 1, failed: 0, needsRecovery: 0 })
      return { results, metrics: testMetrics }
    })
    const progress = vi.fn()
    await expect(moveTrashBatch('/photos', items, progress)).resolves.toEqual(results)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('move_photos_to_trash', {
      folderPath: '/photos', items, onProgress: expect.any(Object), workers: DEFAULT_TRASH_WORKERS,
    })
    expect(progress).toHaveBeenLastCalledWith({ completed: 2, total: 2, failed: 1 })
    const updates = progress.mock.calls.length
    channel!.onmessage({ completed: 1, total: 2, succeeded: 1, failed: 0, needsRecovery: 0 })
    expect(progress).toHaveBeenCalledTimes(updates)
  })

  it('propagates command errors without retrying individual files', async () => {
    mocks.invoke.mockRejectedValue(new Error('duplicate paths'))
    await expect(moveTrashBatch('/photos', [
      { photoPath: '/photos/one.raw', rating: null, tags: [] },
    ])).rejects.toThrow('duplicate paths')
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})


describe('restoreTrashBatch', () => {
  const entry: TrashEntry = {
    id: '1', originalPath: '/photos/one.raw', originalName: 'one.raw',
    deletedAtUnixMs: 1, rating: 5, tags: ['sky'], storedPath: '/trash/1/one.raw',
  }

  it('restores all with one invocation and keeps metadata for completed restores with cleanup errors', async () => {
    const results: RestoreTrashResult[] = [
      { status: 'succeeded', id: '1', entry },
      { status: 'needsRecovery', id: '2', message: 'cleanup failed', restoredEntry: { ...entry, id: '2' } },
      { status: 'failed', id: '3', message: 'destination exists' },
    ]
    let channel: { onmessage: (progress: MoveTrashProgress) => void }
    mocks.invoke.mockImplementation(async (_command, args) => {
      channel = args.onProgress
      channel.onmessage({ completed: 2, total: 3, succeeded: 1, failed: 0, needsRecovery: 1 })
      return { results, metrics: testMetrics }
    })
    const progress = vi.fn()
    await expect(restoreTrashBatch(null, progress)).resolves.toEqual(results)
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('restore_photos_from_trash', {
      entryIds: null, onProgress: expect.any(Object), workers: DEFAULT_TRASH_WORKERS,
    })
    expect(progress).toHaveBeenCalledWith({ completed: 2, total: 3, failed: 1 })
    expect(progress).toHaveBeenLastCalledWith({ completed: 3, total: 3, failed: 2 })
    const updates = progress.mock.calls.length
    channel!.onmessage({ completed: 1, total: 3, succeeded: 1, failed: 0, needsRecovery: 0 })
    expect(progress).toHaveBeenCalledTimes(updates)
  })

  it('supports selected ids and reports empty batches correctly', async () => {
    mocks.invoke.mockResolvedValue({ results: [], metrics: { ...testMetrics, totalItems: 0, workersUsed: 0 } })
    const progress = vi.fn()
    await expect(restoreTrashBatch([], progress)).resolves.toEqual([])
    expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('restore_photos_from_trash', {
      entryIds: [], onProgress: expect.any(Object), workers: DEFAULT_TRASH_WORKERS,
    })
    expect(progress).toHaveBeenLastCalledWith({ completed: 0, total: 0, failed: 0 })
  })

  it('propagates batch errors without falling back to individual commands', async () => {
    mocks.invoke.mockRejectedValue(new Error('conflicting destinations'))
    await expect(restoreTrashBatch(['1', '2'])).rejects.toThrow('conflicting destinations')
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
  })
})


it('uses the fixed internal worker count and records metrics for both operations', async () => {
  mocks.invoke.mockResolvedValue({ results: [], metrics: testMetrics })
  await moveTrashBatch('/photos', [])
  await restoreTrashBatch(null)
  expect(mocks.invoke).toHaveBeenNthCalledWith(1, 'move_photos_to_trash', expect.objectContaining({ workers: DEFAULT_TRASH_WORKERS }))
  expect(mocks.invoke).toHaveBeenNthCalledWith(2, 'restore_photos_from_trash', expect.objectContaining({ workers: DEFAULT_TRASH_WORKERS }))
  expect(getTrashBenchmarks().map((run) => run.operation)).toEqual(['move', 'restore'])
})

it('records individual restores using the same measured batch command', async () => {
  const entry: TrashEntry = { id: '1', originalName: 'one.raw', originalPath: '/photos/one.raw',
    deletedAtUnixMs: 1, rating: 4, tags: [], storedPath: '/trash/1/one.raw' }
  mocks.invoke.mockResolvedValue({ results: [{ status: 'succeeded', id: '1', entry }], metrics: testMetrics })
  await expect(restoreTrashEntry('1')).resolves.toEqual(entry)
  expect(mocks.invoke).toHaveBeenCalledExactlyOnceWith('restore_photos_from_trash', {
    entryIds: ['1'], workers: DEFAULT_TRASH_WORKERS, onProgress: expect.any(Object),
  })
  expect(getTrashBenchmarks()).toHaveLength(1)
})


it('keeps actionable Rust errors for restore notifications', async () => {
  const reason = 'Multiple trash entries have the same photo or settings destination.'
  mocks.invoke.mockRejectedValue(reason)
  await expect(restoreTrashBatch(null)).rejects.toBe(reason)
  expect(trashErrorMessage(reason)).toBe(reason)
  expect(trashErrorMessage(new Error(reason))).toBe(reason)
  expect(trashErrorMessage({ message: reason })).toBe(reason)
})
