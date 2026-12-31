import { beforeEach, expect, test, vi } from 'vitest'
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/plugin-fs', () => ({ exists: vi.fn(), readTextFile: vi.fn(), writeTextFile: vi.fn(), remove: vi.fn(), rename: vi.fn() }))
vi.mock('../src/logger', () => ({ logger: { warn: vi.fn() } }))
import { exists, readTextFile, writeTextFile, rename, remove } from '@tauri-apps/plugin-fs'
import { readSidecar, readSidecarDocument, writeSidecar, deleteSidecar, usableSnapshot } from '../src/editor/sidecar'
import { editSnapshotOf, initHistory, undoable } from '../src/editor/editorHistory'
import { archiveHistory } from '../src/editor/historyPersistence'
import { editorReducer } from '../src/editor/editorReducer'
import { state } from './state'
beforeEach(() => { vi.resetAllMocks(); vi.mocked(exists).mockResolvedValue(true) })

test('atomically persists and restores a complete edit', async () => {
  const snapshot = editSnapshotOf(state())
  snapshot.orientation.quarterTurns = 1
  snapshot.cropRegion = { x: 2, y: 3, width: 40, height: 50 }
  vi.mocked(writeTextFile).mockImplementation(async (_path, content) => { vi.mocked(readTextFile).mockResolvedValue(content) })
  expect(await writeSidecar('/photos/example.raw', snapshot)).toBe(true)
  const temporary = vi.mocked(writeTextFile).mock.calls[0][0]
  expect(temporary).toMatch(/^\/photos\/example.raw.cosmiclights\..+\.tmp$/)
  expect(rename).toHaveBeenCalledWith(temporary, '/photos/example.raw.cosmiclights')
  expect(await readSidecar('/photos/example.raw')).toEqual(snapshot)
})
test.each(['{broken', '{}', '{"app":"CosmicLights","version":1,"snapshot":{}}'])('ignores damaged sidecars: %s', async raw => {
  vi.mocked(readTextFile).mockResolvedValue(raw)
  expect(await readSidecar('/photo')).toBeNull()
})
test('handles missing files and write errors without replacing the existing document', async () => {
  vi.mocked(exists).mockResolvedValue(false)
  expect(await readSidecar('/photo')).toBeNull()
  expect(readTextFile).not.toHaveBeenCalled()
  vi.mocked(writeTextFile).mockRejectedValue(new Error('disk full'))
  expect(await writeSidecar('/photo', editSnapshotOf(state()))).toBe(false)
  expect(rename).not.toHaveBeenCalled()
})
test('drops out-of-frame crops without discarding other edits', () => {
  const snapshot = { ...editSnapshotOf(state()), cropRegion: { x: -1, y: 0, width: 10, height: 10 } }
  expect(usableSnapshot(snapshot, 100, 100)).toEqual({ ...snapshot, cropRegion: null })
})
test('reads legacy version 1 and rejects unknown future versions', async () => {
  const snapshot = editSnapshotOf(state())
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 1, snapshot }))
  expect(await readSidecarDocument('/photo')).toEqual({ snapshot, history: null })
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 99, snapshot }))
  expect(await readSidecarDocument('/photo')).toBeNull()
})
test('default active edit retains the archived variants and redo after reopening', async () => {
  const reduce = undoable(editorReducer)
  let history = initHistory(state())
  history = reduce(history, { type: 'ROTATE_CW' })
  history = reduce(history, { type: 'COMMIT' })
  history = reduce(history, { type: 'UNDO' })
  const archive = archiveHistory(history)
  vi.mocked(writeTextFile).mockImplementation(async (_path, content) => { vi.mocked(readTextFile).mockResolvedValue(content) })
  await writeSidecar('/photo', editSnapshotOf(history.present), archive)
  const saved = await readSidecarDocument('/photo')
  expect(saved?.history?.branches[0].entries).toHaveLength(2)
  history = reduce(initHistory(state()), { type: 'RESTORE_HISTORY', history: saved!.history })
  expect(history.future).toHaveLength(1)
})
test('falls back to the active snapshot when the graph is malformed', async () => {
  const snapshot = editSnapshotOf(state())
  vi.mocked(readTextFile).mockResolvedValue(JSON.stringify({ app: 'CosmicLights', version: 2, snapshot, history: {} }))
  expect(await readSidecarDocument('/photo')).toEqual({ snapshot, history: null })
})
test('cleans the temporary sibling after rename failure and reports failure', async () => {
  vi.mocked(rename).mockRejectedValue(new Error('permission denied'))
  expect(await writeSidecar('/photo', editSnapshotOf(state()))).toBe(false)
  expect(remove).toHaveBeenCalledWith(vi.mocked(writeTextFile).mock.calls[0][0])
})
test('serializes competing writes and a delete to prevent stale saves', async () => {
  const events: string[] = []
  let finish!: () => void
  vi.mocked(writeTextFile).mockImplementationOnce(async () => {
    events.push('first')
    await new Promise<void>((resolve) => { finish = resolve })
  }).mockImplementationOnce(async () => { events.push('second') })
  vi.mocked(remove).mockImplementation(async () => { events.push('delete') })
  const first = writeSidecar('/queued', editSnapshotOf(state()))
  const second = writeSidecar('/queued', editSnapshotOf(state()))
  const deletion = deleteSidecar('/queued')
  await vi.waitFor(() => expect(events).toEqual(['first']))
  finish()
  await Promise.all([first, second, deletion])
  expect(events).toEqual(['first', 'second', 'delete'])
})
