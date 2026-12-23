import { afterEach, expect, it } from 'vitest'
import {
  clearTrashBenchmarks, getTrashBenchmarks, recordTrashBenchmark,
  subscribeTrashBenchmarks, trashBenchmarksCsv,
} from '../src/editor/trashBenchmarks'
import { testMetrics } from './trashMetricsFixture'

afterEach(() => { clearTrashBenchmarks() })

it('notifies measurement subscribers and stops notifying after unsubscribe', () => {
  let calls = 0
  const unsubscribe = subscribeTrashBenchmarks(() => { calls++ })
  recordTrashBenchmark('move', testMetrics, 1000)
  expect(calls).toBe(1)
  unsubscribe()
  clearTrashBenchmarks()
  expect(calls).toBe(1)
})

it('bounds session history and exports distinct copy, sync, wait and total times', () => {
  for (let i = 0; i < 70; i++) recordTrashBenchmark('move', { ...testMetrics, elapsedMs: i }, i + 2)
  const runs = getTrashBenchmarks()
  expect(runs).toHaveLength(64)
  expect(runs[0].metrics.elapsedMs).toBe(6)
  const [header, ...rows] = trashBenchmarksCsv().split('\n')
  expect(rows).toHaveLength(64)
  const fields = header.split(',')
  const values = rows[0].split(',')
  expect(values[fields.indexOf('copyMs')]).toBe('1200')
  expect(values[fields.indexOf('syncMs')]).toBe('300')
  expect(values[fields.indexOf('elapsedMs')]).toBe('6')
  expect(values[fields.indexOf('lockWaitMs')]).toBe('5')
  clearTrashBenchmarks()
  expect(getTrashBenchmarks()).toEqual([])
})
