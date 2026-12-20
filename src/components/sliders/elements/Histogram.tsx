import { SegmentedControl, Stack } from '@mantine/core'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  computeColorHistogram,
  histogramPath,
  type ColorHistogram,
  type HistogramView,
} from '../../../editor/colorHistogram'
import { useEditorStatus } from '../../../editor/editorContext'
import { useLiveHistogram } from '../../../editor/histogramStore'
import type { ImageState } from '../../../editor/image'
import './Histogram.css'

/** The chart uses the full 0–255 tone range on both axes. */
const SIZE = 256

/** One plotted channel: which bins to read and the colour to paint them. */
interface ChannelSpec {
  key: keyof ColorHistogram
  color: string
}

const CHANNELS: Record<HistogramView, ChannelSpec[]> = {
  rgb: [
    { key: 'red', color: '#ff5555' },
    { key: 'green', color: '#55d276' },
    { key: 'blue', color: '#5795ff' },
  ],
  luminance: [{ key: 'luminance', color: 'currentColor' }],
  red: [{ key: 'red', color: '#ff5555' }],
  green: [{ key: 'green', color: '#55d276' }],
  blue: [{ key: 'blue', color: '#5795ff' }],
}

const VIEWS: HistogramView[] = ['rgb', 'luminance', 'red', 'green', 'blue']

export function Histogram() {
  const { t } = useTranslation(['common'])
  const { image } = useEditorStatus()
  const liveHistogram = useLiveHistogram()
  const [view, setView] = useState<HistogramView>('rgb')
  const fallback = useImageHistogram(image)
  const data = liveHistogram ?? fallback
  const channels = CHANNELS[view]
  const max = data === null
    ? 1
    : Math.max(1, ...channels.flatMap(({ key }) => data[key]))

  return (
    <Stack gap="xs" className="histogram-widget">
      <SegmentedControl
        fullWidth
        size="xs"
        value={view}
        onChange={(value) => setView(value as HistogramView)}
        aria-label={t('histogram.view')}
        data={VIEWS.map((value) => ({ value, label: t(`histogram.${value}`) }))}
        disabled={data === null}
      />
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        preserveAspectRatio="none"
        className="image-histogram"
        role="img"
        aria-label={t(`histogram.${view}`)}
      >
        {[64, 128, 192].map((v) => (
          <g key={v} className="image-histogram-grid">
            <line x1={v} y1="0" x2={v} y2={SIZE} />
            <line x1="0" y1={v} x2={SIZE} y2={v} />
          </g>
        ))}
        {data !== null && channels.map(({ key, color }) => (
          <path
            key={key}
            d={histogramPath(data[key], max, SIZE, SIZE)}
            fill={color}
            stroke={color}
            className="image-histogram-channel"
          />
        ))}
      </svg>
    </Stack>
  )
}

/**
 * Original-image histogram for the moment before the canvas publishes its first
 * live measurement (and as a fallback when WebGL is unavailable).
 *
 * Computing this is a canvas downscale plus a pixel read, so it runs from an
 * effect rather than during render: opening or navigating a photo must not wait
 * on the histogram widget. It only depends on `image`, so a slider tick never
 * triggers it — live edits come from the renderer instead.
 */
function useImageHistogram(image: ImageState): ColorHistogram | null {
  const [result, setResult] = useState<{
    image: ImageState
    histogram: ColorHistogram | null
  } | null>(null)

  useEffect(() => {
    if (image === null) return

    let cancelled = false
    // Yield first so the image itself can paint before the readback starts.
    const timer = window.setTimeout(() => {
      if (cancelled) return
      setResult({ image, histogram: computeColorHistogramFromImage(image) })
    }, 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [image])

  return result?.image === image ? result.histogram : null
}

function computeColorHistogramFromImage(image: NonNullable<ImageState>) {
  const bitmap = image.bitmap
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  try {
    const canvas = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true }) as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null
    if (context === null) return null
    context.drawImage(bitmap, 0, 0, width, height)
    return computeColorHistogram(context.getImageData(0, 0, width, height).data, width, height)
  } catch {
    return null
  }
}
