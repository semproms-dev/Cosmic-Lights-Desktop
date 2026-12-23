import { expect, it } from 'vitest'
import { trashGridWindow } from '../src/editor/trashGridLayout'

it('bounds the initial window instead of mounting a thousand entries', () => {
  const layout = trashGridWindow(1000, 600, 440, 0)
  expect(layout.columns).toBe(3)
  expect(layout.start).toBe(0)
  expect(layout.end).toBe(9)
  expect(layout.totalHeight).toBeGreaterThan(100_000)
})

it('moves the row window on scroll and keeps the final entry reachable', () => {
  const middle = trashGridWindow(1000, 600, 440, 200 * 332)
  expect(middle.start).toBe(597)
  expect(middle.end).toBe(609)
  const end = trashGridWindow(1000, 600, 440, 1_000_000)
  expect(end.end).toBe(1000)
  expect(end.end - end.start).toBeLessThan(15)
  expect(end.scrollTop).toBe(end.totalHeight - 440)
})

it('adapts columns on resize and clamps after deletions at the end', () => {
  expect(trashGridWindow(1000, 195, 440, 0).columns).toBe(1)
  expect(trashGridWindow(1000, 1000, 440, 0).columns).toBe(5)
  const small = trashGridWindow(2, 600, 440, 90000)
  expect(small.scrollTop).toBe(0)
  expect([small.start, small.end]).toEqual([0, 2])
  expect(trashGridWindow(0, 600, 440, 0).totalHeight).toBe(0)
})
