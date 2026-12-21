import type { Curves } from '../../editor/curves'
import { histogramFromRgba, type ColorHistogram } from '../../editor/colorHistogram'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useComputedColorScheme } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { useEditor, useView } from '../../editor/editorContext'
import { WebGLRenderer } from '../../editor/gl/renderer'
import { compileCurveTexture } from '../../editor/curvesMath'
import { toRenderAdjustments } from '../../editor/renderAdjustments'
import classes from './AdvancedCurvesModal.module.css'
import { clampZoom } from '../../utils'
import { IDENTITY_VIEW, zoomViewAtPoint, type CanvasView } from '../../editor/crop'

const ZOOM_STEP = 1.1

/** Independent renderer: never publishes into the main histogram store. */
export function AdvancedCurvesPreview({ previewCurves, onHistogram }: { previewCurves?: Curves; onHistogram?: (histogram: ColorHistogram | null) => void }) {
  const { t } = useTranslation(['common'])
  const { image, curves, adjustments, masks, maskAlphas, cropRegion, orientation, geometry, nativeDenoised } = useEditor()
  const { highlightClipping, shadowClipping } = useView()
  const scheme = useComputedColorScheme()
  const ref = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<WebGLRenderer | null>(null)
  const histogramCallback = useRef(onHistogram)
  useEffect(() => { histogramCallback.current = onHistogram }, [onHistogram])
  const [view, setView] = useState<CanvasView>(IDENTITY_VIEW)
  const panRef = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const gl = ref.current?.getContext('webgl2')
    if (!gl) return
    const renderer = new WebGLRenderer(gl)
    rendererRef.current = renderer
    return () => { renderer.dispose(); rendererRef.current = null }
  }, [])

  useEffect(() => {
    if (image) rendererRef.current?.uploadImage(image.bitmap, image.noise)
  }, [image])

  const zoomAtPoint = useCallback((cursorX: number, cursorY: number, factor: number) => {
    setView(v => {
      const newScale = clampZoom(v.scale * factor)
      return zoomViewAtPoint(v, cursorX, cursorY, newScale)
    })
    // `setView` is a `useState` setter reached through the context, so its
    // identity is stable; it is declared only to satisfy the exhaustive-deps rule.
  }, [setView])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !image) return
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.uploadCurves(compileCurveTexture(previewCurves ?? curves))
    renderer.setCrop(cropRegion, image.width, image.height)
    renderer.setOrientation(orientation)
    renderer.setGeometry(geometry)
    renderer.setView(view.scale, view.offsetX, view.offsetY)
    renderer.setHighlightClipping(highlightClipping)
    renderer.setShadowClipping(shadowClipping)
    const color = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number)
    if (color && color.length >= 3) renderer.setBackdrop(color[0] / 255, color[1] / 255, color[2] / 255)
    const values = toRenderAdjustments(adjustments)
    if (nativeDenoised) { values.colorNoise = 0; values.luminanceNoise = 0 }
    let frame = 0
    let histogramTimer = 0
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const width = Math.max(1, Math.round(canvas.clientWidth * dpr))
      const height = Math.max(1, Math.round(canvas.clientHeight * dpr))
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      renderer.render(values, masks, maskAlphas.current, null, width, height)
      if (renderer.isDenoisePending()) frame = requestAnimationFrame(draw)
      else if (histogramCallback.current) {
        window.clearTimeout(histogramTimer)
        histogramTimer = window.setTimeout(() => {
          const pixels = renderer.readDevelopedPreview(256, 256)
          const scale = Math.min(1, 256 / image.width, 256 / image.height)
          histogramCallback.current?.(pixels ? histogramFromRgba(pixels, Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))) : null)
        }, 180)
      }
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(draw) }
    const observer = new ResizeObserver(schedule)
    observer.observe(canvas)
    schedule()
    return () => { observer.disconnect(); cancelAnimationFrame(frame); window.clearTimeout(histogramTimer) }


  }, [image, curves, previewCurves, adjustments, masks, maskAlphas, cropRegion, orientation, geometry, nativeDenoised, highlightClipping, shadowClipping, scheme, view])

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const cursorX = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1
      const cursorY = 1 - ((event.clientY - rect.top) / Math.max(1, rect.height)) * 2
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
      zoomAtPoint(cursorX, cursorY, factor)
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [zoomAtPoint])

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return
    panRef.current = { x: event.clientX, y: event.clientY }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.style.cursor = 'grabbing'
  }
  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const previous = panRef.current
    if (!previous) return
    const rect = event.currentTarget.getBoundingClientRect()
    const dx = ((event.clientX - previous.x) / Math.max(1, rect.width)) * 2
    const dy = -((event.clientY - previous.y) / Math.max(1, rect.height)) * 2
    panRef.current = { x: event.clientX, y: event.clientY }
    setView(current => ({ ...current, offsetX: current.offsetX + dx, offsetY: current.offsetY + dy }))
    event.preventDefault()
  }
  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    panRef.current = null
    event.currentTarget.style.cursor = 'default'
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return <canvas ref={ref} className={classes.previewCanvas} role="img" aria-label={t('curves.advanced.preview')}
    onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} />
}
