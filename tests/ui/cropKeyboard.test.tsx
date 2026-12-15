import { fireEvent, render, screen } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { CropOverlay } from '../../src/editor/CropOverlay'
import { IDENTITY_GEOMETRY } from '../../src/editor/geometry'
import { IDENTITY_ORIENTATION } from '../../src/editor/rotation'
import { IDENTITY_VIEW } from '../../src/editor/crop'

const preview = vi.hoisted(() => ({ active: false }))
const actions = vi.hoisted(() => ({ setCropPreview: vi.fn(), setCrop: vi.fn(), commit: vi.fn(), setView: vi.fn(), setCropOverlay: vi.fn() }))
vi.mock('../../src/editor/editorContext', () => ({
  useEditor: () => ({
    ...actions, image: { width: 1600, height: 900 },
    cropRegion: null, cropRatio: 'Free', cropOrientation: 'landscape',
    cropOverlay: 'thirds', orientation: IDENTITY_ORIENTATION, geometry: IDENTITY_GEOMETRY,
    aligningHorizon: false, cropPreview: preview.active,
  }),
  useView: () => ({ view: IDENTITY_VIEW, setView: actions.setView }),
}))

test('Enter applies without closing and allows subsequent applications', () => {
  render(<><div data-crop-panel><div role="slider" tabIndex={0} /></div><CropOverlay /></>)
  const slider = screen.getByRole('slider')
  slider.focus()
  fireEvent.keyDown(slider, { key: 'Enter' })
  expect(actions.setCrop).toHaveBeenCalledWith({ x: 0, y: 0, width: 1600, height: 900 })
  expect(actions.commit).toHaveBeenCalledTimes(1)
  fireEvent.keyDown(slider, { key: 'Enter', repeat: true })
  expect(actions.commit).toHaveBeenCalledTimes(1)
  expect(actions.setCropPreview).toHaveBeenCalledWith(true)
  expect(slider).toHaveFocus()
  fireEvent.keyDown(slider, { key: 'Enter' })
  expect(actions.commit).toHaveBeenCalledTimes(2)
})

test('Enter in an open select or outside the crop tool does not apply', () => {
  render(<><div data-crop-panel><button aria-expanded="true">Select</button></div><button>Outside</button><CropOverlay /></>)
  fireEvent.keyDown(screen.getByText('Select'), { key: 'Enter' })
  fireEvent.keyDown(screen.getByText('Outside'), { key: 'Enter' })
  expect(actions.commit).not.toHaveBeenCalled()
})


test('applied preview hides the crop overlay without unmounting it', () => {
  const { container, rerender } = render(<CropOverlay />)
  const overlay = container.querySelector('[tabindex="0"]')!
  expect(overlay).toBeVisible()
  preview.active = true
  rerender(<CropOverlay />)
  expect(overlay).not.toBeVisible()
  expect(overlay).toBeInTheDocument()
  preview.active = false
  rerender(<CropOverlay />)
  expect(overlay).toBeVisible()
})
