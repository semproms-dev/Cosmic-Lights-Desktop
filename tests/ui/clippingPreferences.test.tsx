import { useLayoutEffect } from 'react'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { General } from '../../src/components/modals/screen/General.screen.modal'
import { EditorProvider } from '../../src/editor/EditorProvider'
import { useView } from '../../src/editor/editorContext'
import { PREFERENCES_STORAGE_KEY } from '../../src/preferences/preferences'
import { renderUi } from './render'

function ClippingStatus() {
  const { highlightClipping, shadowClipping } = useView()
  return <output aria-label="Clipping">{JSON.stringify({ highlightClipping, shadowClipping })}</output>
}

const clipping = () => JSON.parse(screen.getByLabelText('Clipping').textContent ?? '{}')
const saved = () => JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? '{}')

// The editor must restore clipping even when the settings modal is closed.
test('restores both clipping warnings from saved preferences without the modal', () => {
  localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify({ overExposure: true, subExposure: true }))
  renderUi(<EditorProvider><ClippingStatus /></EditorProvider>)
  expect(clipping()).toEqual({ highlightClipping: true, shadowClipping: true })
})

test('settings independently enable, persist and disable clipping warnings', async () => {
  const user = userEvent.setup()
  renderUi(<EditorProvider><General /><ClippingStatus /></EditorProvider>)
  const highlights = screen.getByRole('switch', { name: 'Aviso de sobreexposición' })
  const shadows = screen.getByRole('switch', { name: 'Aviso de subexposición' })
  expect(clipping()).toEqual({ highlightClipping: false, shadowClipping: false })

  await user.click(highlights)
  expect(highlights).toBeChecked()
  expect(clipping()).toEqual({ highlightClipping: true, shadowClipping: false })
  expect(saved()).toMatchObject({ overExposure: true, subExposure: false })

  await user.click(shadows)
  expect(shadows).toBeChecked()
  expect(clipping()).toEqual({ highlightClipping: true, shadowClipping: true })
  expect(saved()).toMatchObject({ overExposure: true, subExposure: true })

  await user.click(highlights)
  expect(highlights).not.toBeChecked()
  expect(clipping()).toEqual({ highlightClipping: false, shadowClipping: true })

  await user.click(shadows)
  expect(shadows).not.toBeChecked()
  expect(clipping()).toEqual({ highlightClipping: false, shadowClipping: false })
  expect(saved()).toMatchObject({ overExposure: false, subExposure: false })
})

// A canvas consumer must never commit a frame using the previous default.
test('publishes changed clipping defaults without committing the previous value', async () => {
  const user = userEvent.setup()
  const commits: boolean[] = []
  function Observer() {
    const { highlightClipping } = useView()
    useLayoutEffect(() => { commits.push(highlightClipping) })
    return null
  }
  renderUi(<EditorProvider><General /><Observer /></EditorProvider>)
  commits.length = 0

  await user.click(screen.getByRole('switch', { name: 'Aviso de sobreexposición' }))
  expect(commits.length).toBeGreaterThan(0)
  expect(commits.every(Boolean)).toBe(true)
})
