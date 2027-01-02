import { act, fireEvent, renderHook } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { useHorizontalScrollEdges } from '../../src/navigation/elements/useHorizontalScrollEdges'

const observers = new Set<TestResizeObserver>()
class TestResizeObserver implements ResizeObserver {
  targets = new Set<Element>()
  constructor(readonly callback: ResizeObserverCallback) { observers.add(this) }
  observe(target: Element) { this.targets.add(target) }
  unobserve(target: Element) { this.targets.delete(target) }
  disconnect() { observers.delete(this) }
}
beforeEach(() => {
  observers.clear()
  vi.spyOn(globalThis, 'ResizeObserver').mockImplementation(TestResizeObserver)
})
function fixture() {
  const viewport = document.createElement('div')
  const content = document.createElement('div')
  viewport.appendChild(content)
  const dimensions = { total: 1000, visible: 300 }
  Object.defineProperties(viewport, {
    scrollWidth: { get: () => dimensions.total },
    clientWidth: { get: () => dimensions.visible },
  })
  const getViewport = () => viewport
  return { viewport, content, dimensions, getViewport }
}
function scroll(viewport: HTMLElement, left: number) {
  act(() => { viewport.scrollLeft = left; fireEvent.scroll(viewport) })
}
function resize() {
  act(() => { for (const observer of observers) observer.callback([], observer) })
}

test('manual scrolling enables both buttons between the ends and disables the reached end', () => {
  const { viewport, getViewport } = fixture()
  const { result } = renderHook(() => useHorizontalScrollEdges(getViewport, 'photos'))
  expect(result.current).toEqual({ atStart: true, atEnd: false })
  scroll(viewport, 350)
  expect(result.current).toEqual({ atStart: false, atEnd: false })
  scroll(viewport, 700)
  expect(result.current).toEqual({ atStart: false, atEnd: true })
  scroll(viewport, 400)
  expect(result.current).toEqual({ atStart: false, atEnd: false })
  scroll(viewport, 0)
  expect(result.current).toEqual({ atStart: true, atEnd: false })
})

test('fractional offsets and overscroll do not leave buttons incorrectly enabled', () => {
  const { viewport, getViewport } = fixture()
  const { result } = renderHook(() => useHorizontalScrollEdges(getViewport, 'photos'))
  scroll(viewport, 0.6)
  expect(result.current.atStart).toBe(true)
  scroll(viewport, 699.6)
  expect(result.current.atEnd).toBe(true)
  scroll(viewport, 730)
  expect(result.current.atEnd).toBe(true)
  scroll(viewport, -25)
  expect(result.current.atStart).toBe(true)
})

test('resizing the viewport or content updates boundaries even without a scroll event', () => {
  const { viewport, content, dimensions, getViewport } = fixture()
  const { result } = renderHook(() => useHorizontalScrollEdges(getViewport, 'photos'))
  expect([...observers][0].targets).toEqual(new Set([viewport, content]))
  dimensions.visible = 1200
  resize()
  expect(result.current).toEqual({ atStart: true, atEnd: true })
  dimensions.visible = 300
  resize()
  expect(result.current).toEqual({ atStart: true, atEnd: false })
  scroll(viewport, 150)
  dimensions.total = 450
  resize()
  expect(result.current).toEqual({ atStart: false, atEnd: true })
})

test('filtering and collapsing remeasure the actual viewport and clean up observers', () => {
  const { dimensions, getViewport } = fixture()
  const { result, rerender, unmount } = renderHook(
    ({ key, enabled }) => useHorizontalScrollEdges(getViewport, key, enabled),
    { initialProps: { key: 'all', enabled: true } },
  )
  dimensions.total = 200
  rerender({ key: 'filtered', enabled: true })
  expect(result.current).toEqual({ atStart: true, atEnd: true })
  rerender({ key: 'filtered', enabled: false })
  expect(observers.size).toBe(0)
  dimensions.total = 1000
  rerender({ key: 'filtered', enabled: true })
  expect(result.current).toEqual({ atStart: true, atEnd: false })
  unmount()
  expect(observers.size).toBe(0)
})
