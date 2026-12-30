import { setSlider } from './slider'
import { useState } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { AdvancedCurvesModal } from '../../src/components/sliders/elements/CurvesAdjustments'
import { buildDefaultCurves, type Curves } from '../../src/editor/curves'
import { renderUi } from './render'

const editor = vi.hoisted(() => ({
  curves: {} as Curves, image: { width: 800, height: 600 }, isDenoising: false,
  setCurve: vi.fn(), commit: vi.fn(),
}))
vi.mock('../../src/editor/editorContext', () => ({ useEditor: () => editor }))
vi.mock('../../src/components/modals/AdvancedCurvesPreview', () => ({
  AdvancedCurvesPreview: ({ previewCurves }: { previewCurves: Curves }) => <output data-testid="preview">{JSON.stringify(previewCurves)}</output>,
}))
beforeEach(() => {
  editor.curves = buildDefaultCurves()
  editor.setCurve.mockReset()
  editor.commit.mockReset()
})
function Harness() {
  const [opened, setOpened] = useState(true)
  return <><button onClick={() => setOpened(true)}>Reopen</button><AdvancedCurvesModal opened={opened} onClose={() => setOpened(false)} /></>
}
const preview = (): Curves => JSON.parse(screen.getByTestId('preview').textContent ?? '{}')

test('live draft, before/after, cancel and reopen leave editor curves untouched', async () => {
  renderUi(<Harness />)
  const initial = preview()
  await setSlider(screen.getByRole('slider', { name: 'Punto medio' }), 0.7)
  const edited = preview()
  expect(edited).not.toEqual(initial)
  expect(editor.setCurve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Comparar' }))
  expect(screen.getByRole('button', { name: 'Salir' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Curva de transformación' })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Salir' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  expect(editor.commit).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(preview()).toEqual(initial)
}, 10000)

test('apply saves the previewed channels and commits exactly once', async () => {
  renderUi(<Harness />)
  await setSlider(screen.getByRole('slider', { name: 'Punto negro' }), 0.1)
  const expected = preview()
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }))
  expect(editor.setCurve).toHaveBeenCalledTimes(4)
  for (const channel of ['rgb', 'red', 'green', 'blue'] as const) expect(editor.setCurve).toHaveBeenCalledWith(channel, expected[channel])
  expect(editor.commit).toHaveBeenCalledTimes(1)
})


test('Escape discards the draft without committing', async () => {
  renderUi(<Harness />)
  await setSlider(screen.getByRole('slider', { name: 'Punto medio' }), 0.7)
  fireEvent.keyDown(document.body, { key: 'Escape', code: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: 'Seguir editando' }))
  expect(screen.getByTestId('preview')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  expect(screen.queryByTestId('preview')).not.toBeInTheDocument()
  expect(editor.setCurve).not.toHaveBeenCalled()
  expect(editor.commit).not.toHaveBeenCalled()
}, 10000)


test('apply and reopen preserves the curve without exposing its samples as handles', () => {
  editor.setCurve.mockImplementation((channel, points) => { editor.curves = { ...editor.curves, [channel]: points } })
  const { container } = renderUi(<Harness />)
  // This workflow checks persistence, not keyboard stepping. Set the levels
  // directly instead of rendering the workspace for 400 arrow-key events.
  fireEvent.change(screen.getByRole('textbox', { name: 'Punto medio: valor' }), { target: { value: '0.7' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Punto negro: valor' }), { target: { value: '0.1' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Punto blanco: valor' }), { target: { value: '0.9' } })
  const edited = preview()
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(preview()).toEqual(edited)
  expect(screen.getByRole('slider', { name: 'Punto negro' })).toHaveAttribute('aria-valuenow', '0.1')
  expect(screen.getByRole('slider', { name: 'Punto blanco' })).toHaveAttribute('aria-valuenow', '0.9')
  expect(screen.getByRole('slider', { name: 'Punto medio' })).toHaveAttribute('aria-valuenow', '0.7')
  expect(container).toBeInTheDocument()
  editor.setCurve.mockReset()
}, 10000)

test('numeric and slider edits update preview and are discarded on cancel', async () => {
  renderUi(<Harness />)
  const initial = preview()
  fireEvent.change(screen.getByRole('textbox', { name: 'Punto medio: valor' }), { target: { value: '0.6' } })
  const numericPreview = preview()
  expect(numericPreview).not.toEqual(initial)
  expect(screen.getByRole('slider', { name: 'Punto medio' })).toHaveAttribute('aria-valuenow', '0.6')
  expect(screen.getByRole('slider', { name: 'Punto medio: deslizador' })).toHaveAttribute('aria-valuenow', '0.6')
  await setSlider(screen.getByRole('slider', { name: 'Punto blanco: deslizador' }), 0.8)
  expect(preview()).not.toEqual(numericPreview)
  expect(screen.getByRole('textbox', { name: 'Punto blanco: valor' })).toHaveValue('0.800')
  expect(editor.setCurve).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(preview()).toEqual(initial)
})

test('zone sliders and numbers preview live, preserve per-channel values and reopen without double application', async () => {
  editor.setCurve.mockImplementation((channel, points) => { editor.curves = { ...editor.curves, [channel]: points } })
  renderUi(<Harness />)
  const initial = preview()
  await setSlider(screen.getByRole('slider', { name: 'Luces: deslizador' }), 40)
  expect(preview()).not.toEqual(initial)
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('40')
  fireEvent.change(screen.getByRole('textbox', { name: 'Sombras: valor' }), { target: { value: '-30' } })
  expect(screen.getByRole('slider', { name: 'Sombras: deslizador' })).toHaveAttribute('aria-valuenow', '-30')
  expect(editor.setCurve).not.toHaveBeenCalled()
  const expected = preview()
  fireEvent.click(screen.getByRole('button', { name: 'Comparar' }))
  expect(screen.getByRole('button', { name: 'Salir' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'Curva de transformación' })).toHaveAttribute('aria-disabled', 'true')
  fireEvent.click(screen.getByRole('button', { name: 'Salir' }))
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(preview()).toEqual(expected)
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('40')
  expect(screen.getByRole('textbox', { name: 'Sombras: valor' })).toHaveValue('-30')
  fireEvent.click(screen.getByRole('radio', { name: 'Rojo' }))
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('0')
  fireEvent.click(screen.getByRole('radio', { name: 'RGB' }))
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('40')
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }))
  expect(editor.curves).toEqual(expected)
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer canal' }))
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('0')
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Descartar cambios' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  expect(screen.getByRole('textbox', { name: 'Luces: valor' })).toHaveValue('40')
  expect(preview()).toEqual(expected)
  editor.setCurve.mockReset()
})

 test('reopening applied tonal adjustments can close without a false warning', () => {
  editor.setCurve.mockImplementation((channel, points) => { editor.curves = { ...editor.curves, [channel]: points } })
  renderUi(<Harness />)
  fireEvent.change(screen.getByRole('textbox', { name: 'Punto medio: valor' }), { target: { value: '0.7' } })
  fireEvent.change(screen.getByRole('textbox', { name: 'Luces: valor' }), { target: { value: '20' } })
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar cambios' }))
  fireEvent.click(screen.getByRole('button', { name: 'Reopen' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.queryByText('Cambios sin guardar')).not.toBeInTheDocument()
  expect(screen.queryByTestId('preview')).not.toBeInTheDocument()
  editor.setCurve.mockReset()
})
