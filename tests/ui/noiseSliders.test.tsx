import { fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'

import { NoiseAdjustments } from '../../src/components/sliders/elements/DetailsAdjustments'
import { renderUi } from './render'

const { setAdjustment, commit } = vi.hoisted(() => ({
  setAdjustment: vi.fn(),
  commit: vi.fn(),
}))

vi.mock('../../src/editor/editorContext', () => ({
  useEditor: () => ({
    adjustments: { colorNoise: 25, luminanceNoise: 10, luminanceDetail: 5 },
    setAdjustment,
    commit,
  }),
  useEditorStatus: () => ({ image: { width: 1600, height: 900 }, isDenoising: false }),
}))

test('noise sliders read the store and write each one to its own key', () => {
  renderUi(<NoiseAdjustments />)

  const rows = [
    { label: 'Color', key: 'colorNoise', value: 25 },
    { label: 'Luminancia', key: 'luminanceNoise', value: 10 },
    { label: 'Detalle', key: 'luminanceDetail', value: 5 },
  ] as const

  for (const { label, key, value } of rows) {
    const slider = screen.getByRole('slider', { name: label })
    expect(slider).toHaveAttribute('aria-valuenow', String(value))
    // A keyboard nudge is one complete gesture: one preview and one checkpoint.
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    expect(setAdjustment).toHaveBeenCalledWith(key, value + 1)
  }

  expect(commit).toHaveBeenCalledTimes(rows.length)
})
