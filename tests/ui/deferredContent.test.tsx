import { lazy, useState } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { DeferredContent } from '../../src/components/DeferredContent'
import { renderUi } from './render'

test('defers importing until first open and retains state across closes', async () => {
  function Content() {
    const [count, setCount] = useState(0)
    return <button onClick={() => setCount(count + 1)}>Count {count}</button>
  }
  const load = vi.fn(async () => ({ default: Content }))
  const LazyContent = lazy(load)
  const view = renderUi(<DeferredContent opened={false}><LazyContent /></DeferredContent>)
  expect(load).not.toHaveBeenCalled()
  view.rerender(<DeferredContent opened><LazyContent /></DeferredContent>)
  fireEvent.click(await screen.findByRole('button', { name: 'Count 0' }))
  view.rerender(<DeferredContent opened={false}><LazyContent /></DeferredContent>)
  view.rerender(<DeferredContent opened><LazyContent /></DeferredContent>)
  expect(screen.getByRole('button', { name: 'Count 1' })).toBeInTheDocument()
  expect(load).toHaveBeenCalledTimes(1)
})
