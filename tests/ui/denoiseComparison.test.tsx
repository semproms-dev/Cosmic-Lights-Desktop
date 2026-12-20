import { useState } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { DenoiseComparison } from '../../src/components/window/DenoiseComparison'
import { renderUi } from './render'

vi.mock('react-compare-image', () => ({ default: () => <div data-testid="comparison" /> }))

test('keeps zoom for the same image pair and resets it for a new comparison', async () => {
  const user = userEvent.setup()
  function Harness() {
    const [comparison, setComparison] = useState({ beforeUrl: 'before', afterUrl: 'after' })
    return <>
      <button onClick={() => setComparison({ ...comparison })}>Same pair</button>
      <button onClick={() => setComparison({ ...comparison, afterUrl: 'other-after' })}>New pair</button>
      <DenoiseComparison comparison={comparison} />
    </>
  }
  renderUi(<Harness />)
  await user.click(screen.getByRole('button', { name: 'Acercar' }))
  expect(screen.getByText('150%')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Same pair' }))
  expect(screen.getByText('150%')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'New pair' }))
  expect(screen.getByText('100%')).toBeInTheDocument()
})
