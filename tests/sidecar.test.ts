import { beforeEach, expect, test, vi } from 'vitest'
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: vi.fn(), readTextFile: vi.fn(), writeTextFile: vi.fn(), remove: vi.fn(), rename: vi.fn() }))
vi.mock('../src/logger', () => ({ logger: { warn: vi.fn() } }))
import { exists, readTextFile, writeTextFile, rename, remove } from '@tauri-apps/plugin-fs'
import { readSidecar, readSidecarDocument, writeSidecar, usableSnapshot } from '../src/editor/sidecar'
import { editSnapshotOf } from '../src/editor/editorHistory'
import { state } from './state'
beforeEach(() => { vi.resetAllMocks(); vi.mocked(exists).mockResolvedValue(true) })

test('persists and restores a complete edit', async () => {
  const snapshot = editSnapshotOf(state())
  snapshot.orientation.quarterTurns = 1
  snapshot.cropRegion = { x: 2, y: 3, width: 40, height: 50 }
  vi.mocked(writeTextFile).mockImplementation(async (_path, content) => { vi.mocked(readTextFile).mockResolvedValue(content) })
  await writeSidecar('/photos/example.raw', snapshot)
  expect(writeTextFile).toHaveBeenCalledWith(expect.stringMatching(/^\/photos\/example.raw.cosmiclights\..+\.tmp$/), expect.any(String))
  expect(rename).toHaveBeenCalledWith(vi.mocked(writeTextFile).mock.calls[0][0], '/photos/example.raw.cosmiclights')
  expect(await readSidecar('/photos/example.raw')).toEqual(snapshot)
})
test.each(['{broken', '{}', '{"app":"CosmicLights","version":1,"snapshot":{}}'])('ignores damaged sidecars: %s', async raw => {
  vi.mocked(readTextFile).mockResolvedValue(raw)
  expect(await readSidecar('/photo')).toBeNull()
})
test('handles missing files and write errors', async () => {
  vi.mocked(exists).mockResolvedValue(false)
  expect(await readSidecar('/photo')).toBeNull()
  expect(readTextFile).not.toHaveBeenCalled()
  vi.mocked(writeTextFile).mockRejectedValue(new Error('disk full'))
  await expect(writeSidecar('/photo', editSnapshotOf(state()))).resolves.toBe(false)
})
test('drops out-of-frame crops without discarding other edits', () => {
  const snapshot = { ...editSnapshotOf(state()), cropRegion: { x: -1, y: 0, width: 10, height: 10 } }
  expect(usableSnapshot(snapshot, 100, 100)).toEqual({ ...snapshot, cropRegion: null })
})


test('loads v1 documents and rejects future versions', async () => {
  const snapshot = editSnapshotOf(state())
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 1, snapshot }))
  expect(await readSidecarDocument('/photo')).toEqual({ snapshot, history: null })
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 99, snapshot }))
  expect(await readSidecarDocument('/photo')).toBeNull()
})
test('malformed graph falls back to a valid active edit', async () => {
  const snapshot = editSnapshotOf(state())
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 2, snapshot, history: {} }))
  expect(await readSidecarDocument('/photo')).toEqual({ snapshot, history: null })
})
test('rename errors retain the old document and clean temporary files', async () => {
  vi.mocked(rename).mockRejectedValue(new Error('permission denied'))
  expect(await writeSidecar('/photo', editSnapshotOf(state()))).toBe(false)
  expect(remove).toHaveBeenCalledWith(vi.mocked(writeTextFile).mock.calls[0][0])
})
test('serializes competing writes per file', async () => {
  const events: number[] = []
  let finish!: () => void
  vi.mocked(writeTextFile).mockImplementationOnce(async () => {
    events.push(1); await new Promise<void>((resolve) => { finish = resolve })
  }).mockImplementationOnce(async () => { events.push(2) })
  const first = writeSidecar('/queued', editSnapshotOf(state()))
  const second = writeSidecar('/queued', editSnapshotOf(state()))
  await vi.waitFor(() => expect(events).toEqual([1]))
  finish(); await Promise.all([first, second])
  expect(events).toEqual([1, 2])
})
