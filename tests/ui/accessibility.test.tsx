import { expect, test } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Accessibility } from '../../src/components/modals/screen/Accessibility.screen.modal'
import { PREFERENCES_STORAGE_KEY } from '../../src/preferences/preferences'
import { renderUi } from './render'

const saved = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}')

test('motion preference can be enabled, restored on remount and disabled', async () => {
  const user = userEvent.setup()
  const first = renderUi(<Accessibility />)
  const toggle = screen.getByRole('switch', { name: 'Reducir movimiento' })
  expect(toggle).not.toBeChecked()
  await user.click(toggle)
  expect(toggle).toBeChecked()
  expect(document.documentElement).toHaveAttribute('data-reduce-motion')
  expect(saved().reduceMotion).toBe(true)
  first.unmount()
  renderUi(<Accessibility />)
  const restored = screen.getByRole('switch', { name: 'Reducir movimiento' })
  expect(restored).toBeChecked()
  await user.click(restored)
  expect(document.documentElement).not.toHaveAttribute('data-reduce-motion')
  expect(saved().reduceMotion).toBe(false)
})

test('keyboard can operate the motion switch', async () => {
  const user = userEvent.setup()
  renderUi(<Accessibility />)
  await user.tab()
  expect(screen.getByRole('switch')).toHaveFocus()
  await user.keyboard(' ')
  expect(screen.getByRole('switch')).toBeChecked()
})

test('focus and interface size controls apply and persist their selections', async () => {
  const user = userEvent.setup()
  renderUi(<Accessibility />)
  await user.click(screen.getByRole('radio', { name: 'Siempre' }))
  expect(document.documentElement).toHaveAttribute('data-focus-ring', 'always')
  await user.click(screen.getByRole('radio', { name: 'Más grande' }))
  expect(document.documentElement).toHaveAttribute('data-ui-scale', 'larger')
  expect(document.documentElement.style.fontSize).toBe('20.8px')
  expect(saved()).toMatchObject({ focusRing: 'always', uiSize: 'larger' })
})

test('corrupt saved preferences fall back to usable controls', () => {
  localStorage.setItem(PREFERENCES_STORAGE_KEY, '{broken')
  renderUi(<Accessibility />)
  expect(screen.getByRole('switch', { name: 'Reducir movimiento' })).not.toBeChecked()
  expect(saved().reduceMotion).toBe(false)
})
