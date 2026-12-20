import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ActionIcon, Group, Slider, Stack, Text, Tooltip } from '@mantine/core'
import { IconMinus, IconPlus, IconZoomReset } from '@tabler/icons-react'
import ReactCompareImage from 'react-compare-image'
import { useTranslation } from 'react-i18next'
import type { DenoiseComparison as Comparison } from '../../editor/editorContext'

const MIN_ZOOM = 1
const MAX_ZOOM = 8

const clampZoom = (value: number): number => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value))

interface PanState {
  x: number
  y: number
  left: number
  top: number
}

/**
 * Before/after viewer for the native denoise.
 *
 * `react-compare-image` measures its own container to position the wipe slider,
 * so zoom is applied by widening that container inside a scrollable viewport
 * instead of with a CSS `transform`: a transform would change the element's
 * screen rect but not the width the library divides pointer coordinates by, and
 * the slider would stop following the cursor.
 */
export function DenoiseComparison({ comparison }: { comparison: Comparison }) {
  return <ComparisonViewer key={JSON.stringify([comparison.beforeUrl, comparison.afterUrl])} comparison={comparison} />
}

function ComparisonViewer({ comparison }: { comparison: Comparison }) {
  const { t } = useTranslation(['common'])
  const [zoom, setZoom] = useState(1)
  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const viewportRef = useRef<HTMLDivElement>(null)
  const pan = useRef<PanState | null>(null)
  // Where the zoom was anchored, and the content fraction under that point.
  const focus = useRef<{ x: number; y: number; fx: number; fy: number } | null>(null)

  const changeZoom = useCallback((next: number, pointer?: { x: number; y: number }): void => {
    const viewport = viewportRef.current
    const value = clampZoom(next)
    if (value === zoomRef.current) return
    if (viewport !== null) {
      const x = pointer?.x ?? viewport.clientWidth / 2
      const y = pointer?.y ?? viewport.clientHeight / 2
      focus.current = {
        x,
        y,
        fx: (viewport.scrollLeft + x) / Math.max(1, viewport.scrollWidth),
        fy: (viewport.scrollTop + y) / Math.max(1, viewport.scrollHeight),
      }
    }
    zoomRef.current = value
    setZoom(value)
  }, [])

  // The layout has the new width now, so the same content fraction can be put
  // back under the point the user zoomed on.
  useLayoutEffect(() => {
    const viewport = viewportRef.current
    const anchor = focus.current
    if (viewport === null || anchor === null) return
    viewport.scrollLeft = anchor.fx * viewport.scrollWidth - anchor.x
    viewport.scrollTop = anchor.fy * viewport.scrollHeight - anchor.y
    focus.current = null
  }, [zoom])

  // Ctrl/⌘ + wheel zooms towards the cursor. A plain wheel keeps the browser's
  // native scrolling, which is how the user moves around a zoomed comparison.
  useEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const rect = viewport.getBoundingClientRect()
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
      changeZoom(zoomRef.current * factor, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      })
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [changeZoom])

  // The compare component captures every pointerdown on the image to move the
  // wipe. Shift-drag (or middle-drag) is intercepted in the capture phase so it
  // can pan the viewport instead; scrollbars still work normally.
  const startPan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (!event.shiftKey && event.button !== 1) return
    event.preventDefault()
    event.stopPropagation()
    const viewport = event.currentTarget
    pan.current = {
      x: event.clientX,
      y: event.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    }
    viewport.setPointerCapture(event.pointerId)
    viewport.style.cursor = 'grabbing'
  }

  const movePan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const state = pan.current
    if (state === null) return
    const viewport = event.currentTarget
    viewport.scrollLeft = state.left - (event.clientX - state.x)
    viewport.scrollTop = state.top - (event.clientY - state.y)
  }

  const endPan = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (pan.current === null) return
    pan.current = null
    const viewport = event.currentTarget
    viewport.style.cursor = 'default'
    if (viewport.hasPointerCapture(event.pointerId)) {
      viewport.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <Stack gap="xs">
      <Group gap="sm" wrap="wrap" justify="space-between">
        <Group gap="xs" wrap="nowrap">
          <Tooltip label={t('denoiseCompare.zoomOut')}>
            <ActionIcon
              variant="subtle"
              aria-label={t('denoiseCompare.zoomOut')}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => changeZoom(zoom / 1.5)}
            >
              <IconMinus size={16} />
            </ActionIcon>
          </Tooltip>
          <Text size="sm" ta="center" w={52}>
            {Math.round(zoom * 100)}%
          </Text>
          <Tooltip label={t('denoiseCompare.zoomIn')}>
            <ActionIcon
              variant="subtle"
              aria-label={t('denoiseCompare.zoomIn')}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => changeZoom(zoom * 1.5)}
            >
              <IconPlus size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label={t('denoiseCompare.resetZoom')}>
            <ActionIcon
              variant="subtle"
              aria-label={t('denoiseCompare.resetZoom')}
              disabled={zoom === 1}
              onClick={() => changeZoom(1)}
            >
              <IconZoomReset size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
        <Slider
          aria-label={t('denoiseCompare.zoom')}
          value={zoom}
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.1}
          onChange={(value) => changeZoom(value)}
          w={180}
        />
        <Text size="xs" c="dimmed">
          {t('denoiseCompare.zoomHint')}
        </Text>
      </Group>
      <div
        ref={viewportRef}
        style={{
          width: '100%',
          maxHeight: '70vh',
          overflow: 'auto',
          borderRadius: 'var(--mantine-radius-sm)',
          border: '1px solid var(--mantine-color-default-border)',
          cursor: 'default',
          userSelect: 'none',
        }}
        onPointerDownCapture={startPan}
        onPointerMove={movePan}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div style={{ width: `${zoom * 100}%` }}>
          <ReactCompareImage
            leftImage={comparison.beforeUrl}
            rightImage={comparison.afterUrl}
            leftImageLabel={t('denoiseCompare.before')}
            rightImageLabel={t('denoiseCompare.after')}
            sliderLineColor="var(--mantine-color-blue-5)"
          />
        </div>
      </div>
    </Stack>
  )
}
