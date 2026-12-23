import { afterEach, describe, expect, it, vi } from 'vitest'
import { trashProgressReporter } from '../src/editor/trash'

afterEach(() => vi.restoreAllMocks())

describe('trash batch progress', () => {
  it('throttles intermediate reports but publishes final failures immediately', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const onProgress = vi.fn()
    const report = trashProgressReporter(960, onProgress)
    expect(onProgress).toHaveBeenLastCalledWith({ completed: 0, total: 960, failed: 0 })
    report(1, 0)
    report(2, 1)
    expect(onProgress).toHaveBeenCalledTimes(1)
    now = 100
    report(300, 2)
    expect(onProgress).toHaveBeenLastCalledWith({ completed: 300, total: 960, failed: 2 })
    now = 101
    report(960, 3)
    expect(onProgress).toHaveBeenLastCalledWith({ completed: 960, total: 960, failed: 3 })
    expect(onProgress).toHaveBeenCalledTimes(3)
  })

  it('reports an empty batch without dividing by zero or awaiting work', () => {
    const onProgress = vi.fn()
    trashProgressReporter(0, onProgress)
    expect(onProgress).toHaveBeenCalledExactlyOnceWith({ completed: 0, total: 0, failed: 0 })
  })

  it('allows existing callers to omit progress reporting', () => {
    expect(() => trashProgressReporter(1)(1, 1)).not.toThrow()
  })
})
