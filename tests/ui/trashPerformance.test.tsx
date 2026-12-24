import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, test } from 'vitest'
import { TrashPerformanceControls } from '../../src/components/window/TrashPerformanceControls'
import { clearTrashBenchmarks, recordTrashBenchmark } from '../../src/editor/trashBenchmarks'
import { testMetrics } from '../trashMetricsFixture'
import { renderUi } from './render'

// JSDOM does not implement the scrolling API used by Mantine's combobox.
Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: () => {} })

afterEach(() => { clearTrashBenchmarks() })

test('does not expose a worker selector', () => {
  renderUi(<TrashPerformanceControls />)
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  expect(screen.queryByText('Trabajadores')).not.toBeInTheDocument()
})
