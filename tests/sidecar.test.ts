import { beforeEach, expect, test, vi } from 'vitest'
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: vi.fn(), readTextFile: vi.fn(), writeTextFile: vi.fn(), remove: vi.fn() }))
vi.mock('../src/logger', () => ({ logger: { warn: vi.fn() } }))
import { exists, readTextFile, writeTextFile } from '@tauri-apps/plugin-fs'
import { readSidecar, writeSidecar, usableSnapshot } from '../src/editor/sidecar'
import { editSnapshotOf } from '../src/editor/editorHistory'
import { state } from './state'
beforeEach(() => { vi.resetAllMocks(); vi.mocked(exists).mockResolvedValue(true) })

test('persists and restores a complete edit', async () => {
  const snapshot = editSnapshotOf(state())
  snapshot.orientation.quarterTurns = 1
  snapshot.cropRegion = { x: 2, y: 3, width: 40, height: 50 }
  vi.mocked(writeTextFile).mockImplementation(async (_path, content) => { vi.mocked(readTextFile).mockResolvedValue(content) })
  await writeSidecar('/photos/example.raw', snapshot)
  expect(writeTextFile).toHaveBeenCalledWith('/photos/example.raw.cosmiclights', expect.any(String))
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
  await expect(writeSidecar('/photo', editSnapshotOf(state()))).resolves.toBeUndefined()
})
test('drops out-of-frame crops without discarding other edits', () => {
  const snapshot = { ...editSnapshotOf(state()), cropRegion: { x: -1, y: 0, width: 10, height: 10 } }
  expect(usableSnapshot(snapshot, 100, 100)).toEqual({ ...snapshot, cropRegion: null })
})
