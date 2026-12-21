import { renderUi as render } from './render'
import { tonalCurve, tonalCurveSource } from '../../src/editor/tonalCurve'
import { useState } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { CurveEditor } from '../../src/components/sliders/elements/CurveEditor'
import { IDENTITY_CURVE, type CurvePoint } from '../../src/editor/curves'

function setup(disabled = false, initial = IDENTITY_CURVE, showPoints = true) {
  const onChange = vi.fn()
  const onChangeEnd = vi.fn()
  function Harness() {
    const [points, setPoints] = useState<CurvePoint[]>(initial)
    return <CurveEditor channel="rgb" points={points} disabled={disabled} showPoints={showPoints}
      aria-label="Curve" onChange={next => { setPoints(next); onChange(next) }} onChangeEnd={onChangeEnd} />
  }
  render(<Harness />)
  const svg = screen.getByLabelText('Curve')
  Object.assign(svg, {
    getScreenCTM: () => ({ inverse: () => ({}) }),
    createSVGPoint: () => ({ x: 0, y: 0, matrixTransform() { return { x: this.x, y: this.y } } }),
    setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(),
  })
  const pointer = (type: string, x: number, y: number) => fireEvent(svg, new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }))
  return { svg, onChange, onChangeEnd, pointer }
}

test('inserting a point without dragging completes one edit', () => {
  const { svg, onChange, onChangeEnd, pointer } = setup()
  pointer('pointerdown', 128, 128)
  pointer('pointerup', 128, 128)
  expect(onChange).toHaveBeenCalledTimes(1)
  expect(svg.querySelectorAll('circle')).toHaveLength(3)
  expect(onChangeEnd).toHaveBeenCalledTimes(1)
})

test('dragging publishes previews and completes only once', () => {
  const { onChange, onChangeEnd, pointer } = setup()
  pointer('pointerdown', 128, 128)
  pointer('pointermove', 140, 110)
  pointer('pointermove', 150, 100)
  expect(onChange).toHaveBeenCalledTimes(3)
  expect(onChangeEnd).not.toHaveBeenCalled()
  pointer('pointerup', 150, 100)
  pointer('pointercancel', 150, 100)
  expect(onChangeEnd).toHaveBeenCalledTimes(1)
})

test('disabled graph ignores edits', () => {
  const { svg, onChange, onChangeEnd, pointer } = setup(true)
  pointer('pointerdown', 128, 128)
  pointer('pointermove', 140, 110)
  pointer('pointerup', 140, 110)
  fireEvent.doubleClick(svg, { clientX: 128, clientY: 128 })
  expect(onChange).not.toHaveBeenCalled()
  expect(onChangeEnd).not.toHaveBeenCalled()
})

test('double click removes an interior point and completes the edit', () => {
  const { svg, onChangeEnd } = setup(false, [{ x: 0, y: 0 }, { x: 128, y: 128 }, { x: 255, y: 255 }])
  fireEvent.doubleClick(svg, { clientX: 128, clientY: 128 })
  expect(svg.querySelectorAll('circle')).toHaveLength(2)
  expect(onChangeEnd).toHaveBeenCalledTimes(1)
})


test('sampled tonal curves show no editable handles and cannot promote samples to control points', () => {
  const samples = Array.from({ length: 65 }, (_, i) => ({ x: i * 255 / 64, y: i * 255 / 64 }))
  const { svg, onChange, onChangeEnd, pointer } = setup(false, samples, false)
  expect(svg.querySelector('path')).toBeInTheDocument()
  expect(svg.querySelectorAll('circle')).toHaveLength(0)
  pointer('pointerdown', 128, 128)
  pointer('pointermove', 140, 110)
  pointer('pointerup', 140, 110)
  fireEvent.doubleClick(svg, { clientX: 128, clientY: 128 })
  expect(onChange).not.toHaveBeenCalled()
  expect(onChangeEnd).not.toHaveBeenCalled()
  expect(svg.querySelectorAll('circle')).toHaveLength(0)
})

test('histogram is behind the curve and follows the selected channel', () => {
  const bins = Array.from({ length: 256 }, (_, i) => i)
  const histogram = { red: bins, green: bins, blue: bins, luminance: bins }
  const { container, rerender } = render(<CurveEditor channel="rgb" points={IDENTITY_CURVE} histogram={histogram} onChange={() => {}} aria-label="Curve" />)
  expect(container.querySelectorAll('[data-histogram-channel]')).toHaveLength(3)
  const paths = container.querySelectorAll('path')
  expect(paths[0]).toHaveAttribute('data-histogram-channel', 'red')
  expect(paths[paths.length - 1]).not.toHaveAttribute('data-histogram-channel')
  rerender(<CurveEditor channel="blue" points={IDENTITY_CURVE} histogram={histogram} onChange={() => {}} aria-label="Curve" />)
  expect(container.querySelectorAll('[data-histogram-channel]')).toHaveLength(1)
  expect(container.querySelector('[data-histogram-channel]')).toHaveAttribute('data-histogram-channel', 'blue')
})


test('persisted dense curves do not become handles when showPoints defaults to true', () => {
  const samples = Array.from({ length: 65 }, (_, i) => ({ x: i * 255 / 64, y: i * 255 / 64 }))
  const { svg, onChange, pointer } = setup(false, samples)
  expect(svg.querySelectorAll('circle')).toHaveLength(0)
  pointer('pointerdown', 128, 128)
  pointer('pointermove', 140, 110)
  pointer('pointerup', 140, 110)
  expect(onChange).not.toHaveBeenCalled()
})


test('compact editor edits actual nodes of applied tonal curves and preserves their levels', () => {
  const levels = { shadows: 0.1, midtones: 0.6, highlights: 0.9 }
  const applied = tonalCurve(IDENTITY_CURVE, levels)
  const { svg, onChange, onChangeEnd, pointer } = setup(false, applied)
  expect(svg.querySelectorAll('circle')).toHaveLength(2)
  pointer('pointerdown', 128, 128)
  pointer('pointermove', 145, 105)
  pointer('pointerup', 145, 105)
  expect(svg.querySelectorAll('circle')).toHaveLength(3)
  const result = onChange.mock.calls[onChange.mock.calls.length - 1][0] as CurvePoint[]
  expect(tonalCurveSource(result).levels).toEqual(levels)
  expect(tonalCurveSource(result).points).toHaveLength(3)
  expect(result.length).toBeGreaterThan(24)
  expect(onChangeEnd).toHaveBeenCalledTimes(1)
})
