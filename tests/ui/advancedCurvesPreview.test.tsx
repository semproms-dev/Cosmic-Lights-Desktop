import { compileCurveTexture } from '../../src/editor/curvesMath'
import * as histogramStore from '../../src/editor/histogramStore'
import { render } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { AdvancedCurvesPreview } from '../../src/components/modals/AdvancedCurvesPreview'
import { buildDefaultCurves } from '../../src/editor/curves'
import { IDENTITY_ORIENTATION } from '../../src/editor/rotation'
import { IDENTITY_GEOMETRY } from '../../src/editor/geometry'

const renderer = vi.hoisted(() => ({
  uploadImage: vi.fn(), uploadCurves: vi.fn(), setCrop: vi.fn(), setOrientation: vi.fn(),
  setGeometry: vi.fn(), setView: vi.fn(), setHighlightClipping: vi.fn(), setShadowClipping: vi.fn(),
  readDevelopedPreview: vi.fn(() => new Uint8Array(256 * 192 * 4)),
  setBackdrop: vi.fn(), render: vi.fn(), isDenoisePending: vi.fn(() => false), dispose: vi.fn(),
}))
vi.mock('../../src/editor/gl/renderer', () => ({ WebGLRenderer: class { constructor() { return renderer } } }))
vi.mock('@mantine/core', () => ({ useComputedColorScheme: () => 'dark' }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../../src/editor/editorContext', () => ({
  useEditor: () => ({
    image: { bitmap: 'bitmap', width: 800, height: 600, noise: null },
    curves: buildDefaultCurves(), adjustments: {}, masks: [], maskAlphas: { current: new Map() },
    cropRegion: null, orientation: IDENTITY_ORIENTATION, geometry: IDENTITY_GEOMETRY, nativeDenoised: false,
  }),
  useView: () => ({ view: { scale: 4, offsetX: 0.5, offsetY: -0.5 }, highlightClipping: false, shadowClipping: false }),
}))

test('loads the editor image and releases its independent renderer on close', () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext)
  const frames: FrameRequestCallback[] = []
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
  const { unmount } = render(<AdvancedCurvesPreview />)
  expect(renderer.uploadImage).toHaveBeenCalledWith('bitmap', null)
  frames[0](0)
  expect(renderer.render).toHaveBeenCalled()
  expect(renderer.setView).toHaveBeenCalledWith(1, 0, 0)
  unmount()
  expect(renderer.dispose).toHaveBeenCalledTimes(1)
})


test('draft changes reuse the renderer and publish a private histogram', () => {
  vi.useFakeTimers()
  try {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({} as WebGL2RenderingContext)
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { frames.push(callback); return frames.length })
    const publish = vi.spyOn(histogramStore, 'publishHistogram')
    const onHistogram = vi.fn()
    const curves = buildDefaultCurves()
    const { rerender, unmount } = render(<AdvancedCurvesPreview previewCurves={curves} onHistogram={onHistogram} />)
    const edited = { ...curves, rgb: [{ x: 0, y: 0 }, { x: 128, y: 180 }, { x: 255, y: 255 }] }
    rerender(<AdvancedCurvesPreview previewCurves={edited} onHistogram={onHistogram} />)
    expect(renderer.dispose).not.toHaveBeenCalled()
    expect(renderer.uploadCurves).toHaveBeenLastCalledWith(compileCurveTexture(edited))
    frames[frames.length - 1](0)
    vi.advanceTimersByTime(180)
    expect(onHistogram).toHaveBeenCalledTimes(1)
    expect(onHistogram.mock.calls[0][0].red[0]).toBe(256 * 192)
    expect(publish).not.toHaveBeenCalled()
    unmount()
    vi.advanceTimersByTime(500)
    expect(onHistogram).toHaveBeenCalledTimes(1)
    expect(renderer.dispose).toHaveBeenCalledTimes(1)
  } finally { vi.useRealTimers() }
})
