import { render } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { CropOverlay } from '../../src/editor/CropOverlay'
import { GradientOverlay } from '../../src/editor/GradientOverlay'
import { RadialOverlay } from '../../src/editor/RadialOverlay'
import { ObjectPromptOverlay } from '../../src/editor/ObjectPromptOverlay'
import { IDENTITY_GEOMETRY } from '../../src/editor/geometry'
import { IDENTITY_ORIENTATION } from '../../src/editor/rotation'
import { IDENTITY_VIEW } from '../../src/editor/crop'

const state = vi.hoisted(() => ({ image: null as { width: number; height: number } | null }))
const actions = vi.hoisted(() => ({
  setCrop: vi.fn(), commit: vi.fn(), setView: vi.fn(),
  setCropOverlay: vi.fn(), setCropPreview: vi.fn(),
}))
vi.mock('../../src/editor/editorContext', () => ({
  useEditor: () => ({
    ...actions, image: state.image,
    masks: [{
      id: 'mask', gradient: { x1: 0, y1: 0, x2: 1600, y2: 900 },
      radial: { cx: 800, cy: 450, rx: 300, ry: 200, rotation: 0, feather: 0.5 },
      prompt: null,
    }],
    cropRegion: null,
    cropRatio: 'Free', cropOrientation: 'landscape', cropOverlay: null,
    orientation: IDENTITY_ORIENTATION, geometry: IDENTITY_GEOMETRY,
    aligningHorizon: false, cropPreview: false,
  }),
  useView: () => ({ view: IDENTITY_VIEW, setView: actions.setView }),
}))

beforeEach(() => {
  state.image = null
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})

const overlays = [
  { name: 'crop', render: () => <CropOverlay /> },
  { name: 'gradient', render: () => <GradientOverlay maskId="mask" /> },
  { name: 'radial', render: () => <RadialOverlay maskId="mask" /> },
  { name: 'object prompt', render: () => <ObjectPromptOverlay maskId="mask" /> },
]

test.each(overlays)('$name observes its container when an image loads into an empty editor', ({ render: overlay }) => {
  const observe = vi.spyOn(ResizeObserver.prototype, 'observe')
  const disconnect = vi.spyOn(ResizeObserver.prototype, 'disconnect')
  const { container, rerender } = render(overlay())
  expect(container).toBeEmptyDOMElement()

  state.image = { width: 1600, height: 900 }
  rerender(overlay())
  expect(observe).toHaveBeenCalledTimes(1)
  expect(observe).toHaveBeenLastCalledWith(container.firstElementChild)
  expect(container.querySelector('svg')).toBeInTheDocument()

  state.image = null
  rerender(overlay())
  expect(disconnect).toHaveBeenCalledTimes(1)
  expect(container).toBeEmptyDOMElement()

  state.image = { width: 900, height: 1600 }
  rerender(overlay())
  expect(observe).toHaveBeenCalledTimes(2)
  expect(container.querySelector('svg')).toBeInTheDocument()
})

test('crop renders default guides without changing its parent store', () => {
  state.image = { width: 1600, height: 900 }
  const { container } = render(<CropOverlay />)
  expect(container.querySelector('svg')).toBeInTheDocument()
  expect(actions.setCropOverlay).not.toHaveBeenCalled()
})
