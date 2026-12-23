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

test('shows the measured copy and sync sums separately from total time', async () => {
  renderUi(<TrashPerformanceControls />)
  act(() => recordTrashBenchmark('move', testMetrics, 1005))
  const user = userEvent.setup()
  await user.click(screen.getByRole('button', { name: 'Mediciones (1)' }))
  expect(await screen.findByRole('columnheader', { name: 'Copia Σ (s)' })).toBeVisible()
  expect(screen.getByRole('columnheader', { name: 'Sincronización Σ (s)' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '1,2' })).toBeVisible()
  expect(screen.getByRole('cell', { name: '0,3' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Exportar CSV' })).toBeEnabled()
  await user.click(screen.getByRole('button', { name: 'Borrar mediciones' }))
  expect(screen.getByText('Completa un traslado o una restauración para registrar una medición.')).toBeVisible()
})
