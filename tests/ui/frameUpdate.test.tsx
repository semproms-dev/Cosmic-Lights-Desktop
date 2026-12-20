import { act, renderHook } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { useFrameUpdate } from '../../src/editor/useFrameUpdate'

test('coalesces pointer updates and flushes the final value before commit', () => {
  let callback: FrameRequestCallback | undefined
  vi.stubGlobal('requestAnimationFrame', vi.fn(fn => { callback = fn; return 1 }))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const apply = vi.fn()
  const { result, unmount } = renderHook(() => useFrameUpdate(apply))
  act(() => { result.current.queue(1); result.current.queue(2); result.current.queue(3) })
  expect(apply).not.toHaveBeenCalled()
  expect(requestAnimationFrame).toHaveBeenCalledTimes(1)
  act(() => callback!(0))
  expect(apply).toHaveBeenLastCalledWith(3)
  act(() => { result.current.queue(4); result.current.flush() })
  expect(apply).toHaveBeenLastCalledWith(4)
  expect(apply).toHaveBeenCalledTimes(2)
  unmount()
  vi.unstubAllGlobals()
})

test('discards pending values when the target changes or unmounts', () => {
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const apply = vi.fn()
  const { result, rerender, unmount } = renderHook(({ id }) => useFrameUpdate(apply, id), { initialProps: { id: 'a' } })
  act(() => result.current.queue(1))
  rerender({ id: 'b' })
  act(() => result.current.flush())
  expect(apply).not.toHaveBeenCalled()
  act(() => result.current.queue(2))
  unmount()
  expect(cancelAnimationFrame).toHaveBeenCalledTimes(2)
  vi.unstubAllGlobals()
})
