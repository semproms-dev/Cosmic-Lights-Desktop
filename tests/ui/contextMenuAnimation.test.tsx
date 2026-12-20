import { act, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useContextMenu } from 'mantine-contextmenu'
import { ContextMenuProvider } from '../../src/components/AnimatedContextMenuProvider'
import { usePreferences } from '../../src/preferences/PreferencesProvider'
import { PREFERENCES_STORAGE_KEY } from '../../src/preferences/preferences'
import { renderUi } from './render'

vi.mock('mantine-contextmenu', async importOriginal => ({
  ...await importOriginal<typeof import('mantine-contextmenu')>(),
  ContextMenuPortal: ({ onHide, className }: { onHide: () => void; className?: string }) => (
    <button data-testid="menu" className={className} onClick={onHide}>Close</button>
  ),
}))

function Trigger() {
  const { showContextMenu } = useContextMenu()
  const { setReduceMotion } = usePreferences()
  return <>
    <button onContextMenu={showContextMenu([])}>Open</button>
    <button onClick={() => setReduceMotion(true)}>Reduce motion</button>
  </>
}

const matchMedia = window.matchMedia
afterEach(() => {
  window.matchMedia = matchMedia
  vi.useRealTimers()
})

test('keeps the menu mounted during exit and then removes it', () => {
  vi.useFakeTimers()
  renderUi(<ContextMenuProvider><Trigger /></ContextMenuProvider>)
  fireEvent.contextMenu(screen.getByText('Open'))
  fireEvent.click(screen.getByText('Close'))
  expect(screen.getByTestId('menu')).toHaveClass('context-menu-closing')
  act(() => vi.advanceTimersByTime(119))
  expect(screen.getByTestId('menu')).toBeInTheDocument()
  act(() => vi.advanceTimersByTime(1))
  expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
})

test('reopening cancels removal of the new menu', () => {
  vi.useFakeTimers()
  renderUi(<ContextMenuProvider><Trigger /></ContextMenuProvider>)
  fireEvent.contextMenu(screen.getByText('Open'))
  fireEvent.click(screen.getByText('Close'))
  act(() => vi.advanceTimersByTime(60))
  fireEvent.contextMenu(screen.getByText('Open'))
  act(() => vi.advanceTimersByTime(120))
  expect(screen.getByTestId('menu')).not.toHaveClass('context-menu-closing')
})

test.each(['app', 'system'] as const)('closes immediately with reduced motion enabled by %s', source => {
  vi.useFakeTimers()
  if (source === 'app') {
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ reduceMotion: true }))
  } else {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    window.matchMedia = vi.fn(query => ({
      ...media, media: query, matches: query === '(prefers-reduced-motion: reduce)',
    }))
  }
  renderUi(<ContextMenuProvider><Trigger /></ContextMenuProvider>)
  fireEvent.contextMenu(screen.getByText('Open'))
  fireEvent.click(screen.getByText('Close'))
  expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
})

test('enabling reduced motion during exit removes the menu immediately', () => {
  vi.useFakeTimers()
  renderUi(<ContextMenuProvider><Trigger /></ContextMenuProvider>)
  fireEvent.contextMenu(screen.getByText('Open'))
  fireEvent.click(screen.getByText('Close'))
  expect(screen.getByTestId('menu')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Reduce motion'))
  expect(screen.queryByTestId('menu')).not.toBeInTheDocument()
  // The cancelled exit must not remove a subsequently opened menu.
  fireEvent.contextMenu(screen.getByText('Open'))
  act(() => vi.advanceTimersByTime(120))
  expect(screen.getByTestId('menu')).toBeInTheDocument()
})
