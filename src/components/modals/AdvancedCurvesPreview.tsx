import type { Curves } from '../../editor/curves'
import { histogramFromRgba, type ColorHistogram } from '../../editor/colorHistogram'
import { useEffect, useRef } from 'react'
import { useComputedColorScheme } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { useEditor, useView } from '../../editor/editorContext'
import { WebGLRenderer } from '../../editor/gl/renderer'
import { compileCurveTexture } from '../../editor/curvesMath'
import { toRenderAdjustments } from '../../editor/renderAdjustments'
import classes from './AdvancedCurvesModal.module.css'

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

  useEffect(() => {
    const canvas = ref.current
    if (!canvas || !image) return
    const renderer = rendererRef.current
    if (!renderer) return
    renderer.uploadCurves(compileCurveTexture(previewCurves ?? curves))
    renderer.setCrop(cropRegion, image.width, image.height)
    renderer.setOrientation(orientation)
    renderer.setGeometry(geometry)
    renderer.setView(1, 0, 0)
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
  }, [image, curves, previewCurves, adjustments, masks, maskAlphas, cropRegion, orientation, geometry, nativeDenoised, highlightClipping, shadowClipping, scheme])

  return <canvas ref={ref} className={classes.previewCanvas} role="img" aria-label={t('curves.advanced.preview')} />
}
