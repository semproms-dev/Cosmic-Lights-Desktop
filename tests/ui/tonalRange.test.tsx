import { setSlider } from './slider'
import { fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { TonalRange } from '../../src/components/modals/TonalRange'
import { renderUi } from './render'

test('tonal markers start neutral and cannot cross each other', () => {
  const onChange = vi.fn()
  renderUi(<TonalRange onChange={onChange} />)
  const shadows = screen.getByRole('slider', { name: 'Punto negro' })
  const midtones = screen.getByRole('slider', { name: 'Punto medio' })
  const highlights = screen.getByRole('slider', { name: 'Punto blanco' })
  expect(shadows).toHaveAttribute('aria-valuenow', '0')
  expect(midtones).toHaveAttribute('aria-valuenow', '0.5')
  expect(highlights).toHaveAttribute('aria-valuenow', '1')
  fireEvent.keyDown(shadows, { key: 'End' })
  expect(shadows).toHaveAttribute('aria-valuenow', '0.499')
  fireEvent.keyDown(highlights, { key: 'Home' })
  expect(highlights).toHaveAttribute('aria-valuenow', '0.501')
  expect(onChange).toHaveBeenLastCalledWith({ shadows: 0.499, midtones: 0.5, highlights: 0.501 })
})

test('numeric values, sliders and markers stay synchronized with bounded values', async () => {
  const onChange = vi.fn()
  renderUi(<TonalRange onChange={onChange} />)
  const marker = screen.getByRole('slider', { name: 'Punto negro' })
  const slider = screen.getByRole('slider', { name: 'Punto negro: deslizador' })
  const number = screen.getByRole('textbox', { name: 'Punto negro: valor' })
  fireEvent.change(number, { target: { value: '0.2' } })
  expect(marker).toHaveAttribute('aria-valuenow', '0.2')
  expect(slider).toHaveAttribute('aria-valuenow', '0.2')
  await setSlider(slider, 0.3)
  expect(marker).toHaveAttribute('aria-valuenow', '0.3')
  expect(number).toHaveValue('0.300')
  await setSlider(marker, 0.1)
  expect(number).toHaveValue('0.100')
  expect(slider).toHaveAttribute('aria-valuenow', '0.1')
  fireEvent.change(number, { target: { value: '1' } })
  expect(marker).toHaveAttribute('aria-valuenow', '0.499')
  fireEvent.change(number, { target: { value: '' } })
  fireEvent.blur(number)
  expect(number).toHaveValue('0.499')
  expect(onChange).toHaveBeenLastCalledWith({ shadows: 0.499, midtones: 0.5, highlights: 1 })
})

test('disabled tonal inputs cannot be edited', () => {
  renderUi(<TonalRange disabled />)
  for (const slider of screen.getAllByRole('slider')) expect(slider).toHaveAttribute('data-disabled')
  for (const input of screen.getAllByRole('textbox')) expect(input).toBeDisabled()
})
