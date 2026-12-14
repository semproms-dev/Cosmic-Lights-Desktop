import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'
import { WelcomeScreen } from '../../src/components/welcome/WelcomeScreen'
import { renderUi } from './render'
import { logger } from '../../src/logger'
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))

const props = () => ({ lastFolderPath: null, lastPhotoPath: null,
  onContinue: vi.fn(), onNewDirectory: vi.fn(), onOpenSettings: vi.fn(), onOpenEmpty: vi.fn() })

test('continue is disabled without a previous folder', async () => {
  const callbacks = props()
  renderUi(<WelcomeScreen {...callbacks} />)
  const button = screen.getByRole('button', { name: /Continuar la sesión anterior/ })
  expect(button).toBeDisabled()
  await userEvent.setup().click(button)
  expect(callbacks.onContinue).not.toHaveBeenCalled()
})

test('continue displays the previous folder and invokes its action', async () => {
  const callbacks = props()
  renderUi(<WelcomeScreen {...callbacks} lastFolderPath="/photos/Trip" lastPhotoPath="/photos/Trip/moon.raw" />)
  const button = screen.getByRole('button', { name: /Continuar la sesión anterior/ })
  expect(button).toHaveTextContent('Trip')
  await userEvent.setup().click(button)
  expect(callbacks.onContinue).toHaveBeenCalledTimes(1)
})

test('opening settings invokes the settings action', async () => {
  const callbacks = props()
  renderUi(<WelcomeScreen {...callbacks} />)
  await userEvent.setup().click(screen.getByRole('button', { name: /Ajustes/ }))
  expect(callbacks.onOpenSettings).toHaveBeenCalledTimes(1)
  expect(callbacks.onNewDirectory).not.toHaveBeenCalled()
})

test('pending directory action blocks duplicate clicks and re-enables buttons on completion', async () => {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const callbacks = { ...props(), onNewDirectory: vi.fn(() => pending) }
  renderUi(<WelcomeScreen {...callbacks} />)
  const user = userEvent.setup()
  const directory = screen.getByRole('button', { name: /Abrir un nuevo directorio/ })
  await user.click(directory)
  expect(directory).toHaveAttribute('aria-busy', 'true')
  for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled()
  await user.click(directory)
  expect(callbacks.onNewDirectory).toHaveBeenCalledTimes(1)
  await act(async () => { finish(); await pending })
  expect(directory).toBeEnabled()
  expect(directory).toHaveAttribute('aria-busy', 'false')
})

test('failed directory action unlocks the interface for a retry', async () => {
  vi.spyOn(logger, 'error').mockImplementation(() => {})
  const callbacks = { ...props(), onNewDirectory: vi.fn().mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue(undefined) }
  renderUi(<WelcomeScreen {...callbacks} />)
  const user = userEvent.setup()
  const directory = screen.getByRole('button', { name: /Abrir un nuevo directorio/ })
  await user.click(directory)
  expect(directory).toBeEnabled()
  await user.click(directory)
  expect(callbacks.onNewDirectory).toHaveBeenCalledTimes(2)
})

test('welcome carousel continues changing photos with reduced motion enabled', async () => {
  window.localStorage.setItem('cosmiclights.preferences', JSON.stringify({ language: 'es', reduceMotion: true }))
  vi.useFakeTimers()
  try {
    renderUi(<WelcomeScreen {...props()} />)
    const slides = screen.getAllByRole('link', { hidden: true }).filter(link => link.className.includes('slide'))
    expect(slides[0]).toHaveAttribute('aria-hidden', 'false')
    await act(async () => { vi.advanceTimersByTime(5000) })
    expect(slides[0]).toHaveAttribute('aria-hidden', 'true')
    expect(slides[1]).toHaveAttribute('aria-hidden', 'false')
  } finally {
    vi.useRealTimers()
  }
})
