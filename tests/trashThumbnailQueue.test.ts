import { expect, it, vi } from 'vitest'
import { TrashThumbnailQueue } from '../src/editor/trashThumbnailQueue'
import type { TrashEntry } from '../src/editor/trash'

const entry = (id: number): TrashEntry => ({ id: String(id), storedPath: `/trash/${id}/photo.raw`, originalPath: `/photos/${id}.raw`, originalName: `${id}.raw`, deletedAtUnixMs: 1, rating: null, tags: [] })
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

it('keeps at most four requests active and replaces stale queued work after a scroll', async () => {
  const pending: (() => void)[] = []
  const load = vi.fn((item: TrashEntry) => new Promise<string>((resolve) => { pending.push(() => resolve(item.storedPath)) }))
  const queue = new TrashThumbnailQueue(load)
  queue.setVisible(Array.from({ length: 10 }, (_, i) => entry(i)), true)
  await tick()
  expect(load).toHaveBeenCalledTimes(4)
  queue.setVisible(Array.from({ length: 10 }, (_, i) => entry(100 + i)), true)
  pending.splice(0).forEach((finish) => finish())
  await tick()
  expect(load).toHaveBeenCalledTimes(8)
  expect(load.mock.calls.slice(4).map(([item]) => item.id)).toEqual(['100', '101', '102', '103'])
  queue.setVisible([], false)
  pending.splice(0).forEach((finish) => finish())
  await tick()
  expect(load).toHaveBeenCalledTimes(8)
})

it('reuses previews during item mutations and skips recovery entries', async () => {
  const load = vi.fn(async (item: TrashEntry) => item.storedPath)
  const queue = new TrashThumbnailQueue(load)
  queue.setVisible([entry(1), entry(2), { ...entry(3), recoveryRequired: true }], true)
  await tick()
  queue.setVisible([entry(2)], true)
  await tick()
  expect(load).toHaveBeenCalledTimes(2)
  expect(queue.read(entry(2).storedPath)).toBe(entry(2).storedPath)
})

it('caches failed previews without retry loops and bounds old cached references', async () => {
  const load = vi.fn(async (item: TrashEntry) => {
    if (item.id === '0') throw new Error('unreadable')
    return item.storedPath
  })
  const queue = new TrashThumbnailQueue(load)
  queue.setVisible([entry(0)], true)
  await tick()
  expect(queue.read(entry(0).storedPath)).toBeNull()
  queue.setVisible([entry(0)], true)
  await tick()
  expect(load).toHaveBeenCalledTimes(1)
  for (let i = 1; i <= 130; i++) {
    queue.setVisible([entry(i)], true)
    await tick()
  }
  expect(queue.read(entry(0).storedPath)).toBeUndefined()
  expect(queue.read(entry(130).storedPath)).toBe(entry(130).storedPath)
})
