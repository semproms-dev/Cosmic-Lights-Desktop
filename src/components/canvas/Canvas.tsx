import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useEditor, useView } from '../../editor/editorContext'
import { buildDefaultCurves } from '../../editor/curves'
import { compileCurveTexture } from '../../editor/curvesMath'
import { buildInitialAdjustments } from '../../editor/editorReducer'
import { histogramFromRgba } from '../../editor/colorHistogram'
import { publishHistogram } from '../../editor/histogramStore'
import { WebGLRenderer } from '../../editor/gl/renderer'
import { toRenderAdjustments } from '../../editor/renderAdjustments'
import { logger } from '../../logger'
import { useComputedColorScheme } from '@mantine/core'
import { useContextMenu } from 'mantine-contextmenu'
import { ConfirmDialog } from '../window/ConfirmDialog'
import { usePhotoActions } from '../../editor/photoActions'
import { clampZoom } from '../../utils'
import { displayScale, IDENTITY_VIEW, pointerToImagePoint, zoomViewAtPoint } from '../../editor/crop'
import { IDENTITY_GEOMETRY } from '../../editor/geometry'
import {
  brushRadiusPx,
  EMPTY_OBJECT_PROMPT,
  promptBoxFromCorners,
  withPromptPoint,
} from '../../editor/masks'
import type { BrushMode, Mask, MaskPoint, NormalizedPoint, ObjectPrompt } from '../../editor/masks'
import { DropOverlay } from './DropOverlay'
import { isSupportedFile } from './rawFormats'

/** Per wheel notch, the fitted image grows/shrinks by this factor. */
const ZOOM_STEP = 1.1

/**
 * Quiet period (ms) before the histogram is measured.
 *
 * `gl.readPixels` waits for the GPU to finish every queued frame, so sampling
 * on each slider tick inserted a full pipeline stall into the middle of the
 * drag — and made dragging feel slower than the render itself. Waiting for the
 * frames to stop keeps the readback out of the interactive path: while a slider
 * or curve moves, redraws keep resetting the timer, and the histogram catches up
 * once the gesture settles. The image remains the live feedback during the drag;
 * the chart simply stops competing with it for the GPU.
 */
const HISTOGRAM_SETTLE_MS = 180

// Stable empty mask list for the before/after preview. A fresh `[]` each render
// would be a new reference and re-fire the draw effect on every render.
const NO_MASKS: Mask[] = []

interface CanvasProps {
  /**
   * True while the Crop tool is active. The image is then rendered UNcropped so
   * the crop overlay — which maps its frame and handles against the full-image
   * coordinates — stays aligned and lets an existing crop be re-adjusted. The
   * committed crop is reapplied as soon as the tool is left.
   */
  cropping?: boolean
  /**
   * Id of the brush mask to paint into, or `null`/absent when not painting. When
   * set, a pointer drag paints the mask instead of panning the view. Coordinates
   * assume the fitted (non-zoomed) view, matching the crop overlay.
   */
  brushMaskId?: string | null
  /**
   * Id of the linear-gradient mask to define by dragging, or `null`/absent
   * otherwise. When set, a pointer drag sets that mask's ramp (anchor → release)
   * instead of panning. Like the brush, coordinates assume the fitted view.
   */
  gradientMaskId?: string | null
  /**
   * Id of the radial-gradient mask to define by dragging, or `null`/absent
   * otherwise. When set, a pointer drag sets that mask's ellipse: the press point
   * is the centre and the drag delta the semi-axes. Like the linear gradient,
   * coordinates assume the fitted view.
   */
  radialMaskId?: string | null
  /**
   * Id of the mask to show as a red editing overlay (the selected mask while the
   * Masks tool is open), or `null` to render normally.
   */
  overlayMaskId?: string | null
  /**
   * Id of the promptable object mask being pointed at, or `null`/absent
   * otherwise. When set, a click adds a foreground point (shift-click a
   * background one) and a drag encloses the object in a box, instead of panning.
   * Like the other tools, coordinates assume the fitted view.
   */
  objectMaskId?: string | null
}

/**
 * A drag with the object tool armed: where it started (normalised [0,1]) and
 * whether it has travelled far enough to count as a box rather than a click.
 */
interface ObjectDrag {
  anchor: NormalizedPoint
  /** Press position in CSS pixels — the click/drag threshold is a screen distance. */
  screen: { x: number; y: number }
  moved: boolean
}

/**
 * How far (CSS px) the pointer must travel before a press counts as a box drag
 * rather than a click. Small enough to feel deliberate, large enough to survive
 * the wobble of a click on a trackpad.
 */
const OBJECT_DRAG_THRESHOLD = 6

/**
 * How long the noise sliders must sit still before the slow denoise runs (ms).
 *
 * Long enough to sit out the gap between two deliberate nudges of a slider —
 * starting a pass the user is about to invalidate wastes a second of GPU and
 * makes the app feel like it is fighting them — and short enough that letting go
 * feels like it finished rather than like it forgot.
 */
const DENOISE_SETTLE_MS = 400

/**
 * Central editor canvas. Renders the decoded image through the WebGL pipeline,
 * applying the live adjustments from the shared editor store. Redraws on image
 * change, adjustment change or resize, batching each into a single animation
 * frame. The image keeps its aspect ratio (letterboxed) inside the container.
 */
export function Canvas({ cropping = false, brushMaskId = null, gradientMaskId = null, radialMaskId = null, overlayMaskId = null, objectMaskId = null }: CanvasProps) {
  const { t } = useTranslation(['common'])
  const { 
    image, 
    adjustments, 
    curves, 
    masks, 
    maskAlphas, 
    resetAdjustements, 
    resetCurves, 
    loadImage, 
    cropRegion,
    clearCrop,
    setCropRatio,
    setCropOrientation,
    resetDialogOpen, 
    closeResetDialog, 
    addBrushStroke,
    brush,
    setMaskGradient,
    setMaskRadial,
    setObjectPrompt,
    commit,
    orientation,
    rotationSpin,
    resetOrientation,
    showOriginal,
    commitToken,
    geometry,
    resetGeometry,
    removeMask,
    nativeDenoised,
  } = useEditor()
  const { view, setView, highlightClipping, shadowClipping } = useView()

  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Wrapper that plays the quarter-turn spin. Rotated only during the animation.
  const spinRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<WebGLRenderer | null>(null)
  const { showContextMenu, isContextMenuVisible } = useContextMenu()
  const menuVisibleRef = useRef(isContextMenuVisible)
  menuVisibleRef.current = isContextMenuVisible
  const { buildActivePhotoContextMenu } = usePhotoActions()
  // 'auto' resolved to what is actually on screen, which is what the backdrop
  // has to match. Falls back to the provider's own default scheme.
  const colorScheme = useComputedColorScheme('dark')
  // Holds the last pointer position while panning; null when not dragging.
  const panRef = useRef<{ x: number; y: number } | null>(null)
  // Pan movement accumulated since the last animation frame. A high-polling-rate
  // mouse fires pointermove far more often than the display refreshes; applying
  // every event straight to React state re-rendered the whole editor dozens of
  // times per frame and was what made panning feel sluggish. Coalesce the deltas
  // and flush them once per frame instead.
  const panPendingRef = useRef<{ dx: number; dy: number } | null>(null)
  const panFrameRef = useRef(0)
  // Which path started the current pan: the canvas' own pointer handlers, or
  // the viewport capture listener that keeps overlay handles from swallowing a
  // middle-button drag. Guards against both paths applying the same movement.
  const panOwnerRef = useRef<'canvas' | 'viewport' | null>(null)
  // Stable bridge to the latest `flushPan`, so the native viewport listeners can
  // be registered once instead of on every render.
  const flushPanRef = useRef<() => void>(() => {})
  // Set to true by the pan/zoom handlers to signal that the next draw only
  // changes the view transform (pan/zoom) and can skip the full GPU pipeline
  // (denoise, develop, mask stacking, blurs) — only the composite pass needs
  // to re-run with the new view matrix.
  const viewOnlyRef = useRef(false)
  // Redraws the scene on demand (set by the render effect). Live brush painting
  // calls this after each stamp, since it changes no React state to react to.
  const drawRef = useRef<() => void>(() => {})
  // Coalesces a redraw into the next frame (set by the render effect). The
  // resize observer lives for the canvas' whole lifetime, so it needs a stable
  // way to ask for a frame without recreating the observer itself.
  const scheduleRef = useRef<() => void>(() => {})
  // Latest histogram readback routine, rebuilt with the draw effect so it sees
  // the current image, and kept outside the effect so a throttled read that is
  // already queued can use it after the effect has re-run.
  const readHistogramRef = useRef<() => void>(() => {})
  // Pending readback timer. It survives draw effect re-runs on purpose: each
  // tick resets the countdown from `requestHistogram`, so the read only runs
  // once the stream of redraws stops (see `HISTOGRAM_SETTLE_MS`).
  const histogramTimerRef = useRef(0)
  // Active brush stroke while painting: the accumulated points (image px), the
  // last one, and the brush it was started with — frozen at pointer-down so
  // resizing mid-drag can't make the committed stroke differ from the strokes
  // that were live-painted. Null when not painting.
  const strokeRef = useRef<
    { points: MaskPoint[]; last: MaskPoint; radius: number; hardness: number; mode: BrushMode } | null
  >(null)
  // Anchor (full-effect point, image px) of the gradient being dragged, or null
  // when not dragging one.
  const gradientAnchorRef = useRef<MaskPoint | null>(null)
  // Anchor (ellipse centre, image px) of the radial mask being dragged, or null
  // when not dragging one.
  const radialAnchorRef = useRef<MaskPoint | null>(null)
  // The object-prompt gesture in progress (click or box drag), or null.
  const objectDragRef = useRef<ObjectDrag | null>(null)
  // Brush cursor ring position/size in CSS px, or null when the pointer is off
  // the canvas or not in brush mode.
  const [brushCursor, setBrushCursor] = useState<{ x: number; y: number; d: number } | null>(null)
  const brushCursorPositionRef = useRef<{ x: number; y: number } | null>(null)
  const brushCursorPendingRef = useRef<{ x: number; y: number; d: number } | null>(null)
  const brushCursorFrameRef = useRef(0)
  // Rubber band for the object box being dragged, in CSS px, or null. Kept local
  // (and in screen space) on purpose: the store only hears about the box once, on
  // release, so a drag costs no bitmap clones and needs no debouncing. Quarter
  // turns map an axis-aligned rectangle to an axis-aligned one, so what the band
  // encloses on screen is exactly what the box encloses in the image.
  const [objectBand, setObjectBand] = useState<{ x: number; y: number; w: number; h: number } | null>(null)

  // A file dropped or picked via the DropOverlay; ignore anything the app cannot
  // open (a RAW it does not know, or any non-photo).
  const handleDropFile = (file: File) => {
    if (!isSupportedFile(file)) return
    void loadImage(file)
  }

  // While a context menu is open it owns the pointer. Cancel any gesture that
  // was in flight — including a queued pan frame — so moving the mouse over the
  // canvas cannot move the image until the menu is dismissed.
  useEffect(() => {
    if (!isContextMenuVisible) return
    panRef.current = null
    panPendingRef.current = null
    if (panFrameRef.current !== 0) {
      cancelAnimationFrame(panFrameRef.current)
      panFrameRef.current = 0
    }
    strokeRef.current = null
    gradientAnchorRef.current = null
    radialAnchorRef.current = null
    objectDragRef.current = null
    setObjectBand(null)
    clearBrushCursor()
  }, [isContextMenuVisible])

  // Create the renderer once, bound to the canvas's WebGL2 context.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) {
      return
    }
    const gl = canvas.getContext('webgl2')
    if (gl === null) {
      logger.error('Canvas: WebGL2 is not available in this browser')
      return
    }
    rendererRef.current = new WebGLRenderer(gl)
    return () => {
      rendererRef.current?.dispose()
      rendererRef.current = null
    }
  }, [])

  // Upload the decoded frame to the GPU only when the image itself changes.
  useEffect(() => {
    const renderer = rendererRef.current
    if (renderer === null) {
      return
    }
    if (image === null) {
      renderer.clearImage()
      return
    }
    renderer.uploadImage(image.bitmap, image.noise)
  }, [image])

  // Recompile and upload the tone-curve LUTs only when the curves change. Runs
  // before the redraw effect below (both depend on `curves`) so the texture is
  // current by the time the frame draws. While showing the original, the LUT is
  // the identity line so the shader applies no tonal curve.
  useEffect(() => {
    rendererRef.current?.uploadCurves(compileCurveTexture(showOriginal ? buildDefaultCurves() : curves))
  }, [curves, showOriginal])

  // Debounce the histogram readback until the redraws stop. The read is
  // deliberately not part of `draw`: `gl.readPixels` waits for the GPU and must
  // not sit between the composite and the browser's present, or between two
  // frames of an ongoing drag.
  const requestHistogram = useCallback(() => {
    if (histogramTimerRef.current !== 0) {
      window.clearTimeout(histogramTimerRef.current)
    }
    histogramTimerRef.current = window.setTimeout(() => {
      histogramTimerRef.current = 0
      readHistogramRef.current()
    }, HISTOGRAM_SETTLE_MS)
  }, [])

  // Drop any queued readback and fall back to the original image's histogram
  // while a new frame is decoded, so the widget never shows the previous photo.
  useEffect(() => {
    if (histogramTimerRef.current !== 0) {
      window.clearTimeout(histogramTimerRef.current)
      histogramTimerRef.current = 0
    }
    publishHistogram(null)
  }, [image])

  // The before/after preview shows the untouched photo, so measure that instead
  // of carrying the edited histogram over.
  useEffect(() => {
    if (!showOriginal) return
    if (histogramTimerRef.current !== 0) {
      window.clearTimeout(histogramTimerRef.current)
      histogramTimerRef.current = 0
    }
    publishHistogram(null)
  }, [showOriginal])

  // Redraw on image/adjustment change or resize, coalesced into one frame.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) {
      return
    }
    let frame = 0

    const draw = () => {
      frame = 0
      const renderer = rendererRef.current
      if (renderer === null) {
        return
      }
      // Size the buffer from the *layout* box (`offset*`), not
      // `getBoundingClientRect()`: during the rotation spin the canvas sits inside
      // a transformed wrapper, and the client rect would report the rotated box —
      // swapping width/height and baking a wrong aspect into the buffer.
      const dpr = window.devicePixelRatio || 1
      const width = Math.round(canvas.offsetWidth * dpr)
      const height = Math.round(canvas.offsetHeight * dpr)
      // Assigning width/height reallocates and clears the drawing buffer even
      // when the value is unchanged, which a pan does every frame. Only touch
      // them when the size actually moved.
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      // Consume and reset the view-only flag. When the pan/zoom handler set it,
      // passes 0-3 (denoise, develop, mask stacking, blurs) are skipped and only
      // the composite re-runs with the updated view transform — cutting the GPU
      // work by ~80 % during interactive navigation.
      const viewOnly = viewOnlyRef.current
      viewOnlyRef.current = false
      if(image != null) {
        // While cropping, show the full frame so the overlay stays aligned. Same
        // in the before/after preview, where the original has no crop either.
        renderer.setCrop(cropping || showOriginal ? null : cropRegion, image.width, image.height)
        renderer.setOrientation(orientation);
        // The before/after preview shows the photo as it opened, so it must not
        // carry the geometry either — same rule as the adjustments and masks
        // below. The crop tool DOES keep it: the overlay is placed through the
        // very same transform, so the two stay glued together.
        renderer.setGeometry(showOriginal ? IDENTITY_GEOMETRY : geometry);
      }
      renderer.setView(view.scale, view.offsetX, view.offsetY)
      const renderAdjustments = toRenderAdjustments(
        showOriginal ? buildInitialAdjustments() : adjustments,
      )
      // El filtro nativo ya limpió la imagen: dejar que el shader vuelva a
      // denoisear produciría un resultado sobre-suavizado. Los sliders del usuario
      // no se tocan, solo se neutralizan en el pase de render.
      if (nativeDenoised && !showOriginal) {
        renderAdjustments.colorNoise = 0
        renderAdjustments.luminanceNoise = 0
      }
      renderer.render(
        renderAdjustments,
        showOriginal ? NO_MASKS : masks,
        maskAlphas.current,
        showOriginal ? null : overlayMaskId,
        width,
        height,
        viewOnly,
        strokeRef.current !== null,
      )
      if (image !== null && !showOriginal && !viewOnly) {
        // Use the full-image developed texture, not the visible canvas: viewport
        // sampling made the histogram shift as users panned or zoomed the photo.
        // Throttled through a timer, never awaited here.
        requestHistogram()
      }
      // The quality denoise hands back a slice of itself per frame rather than
      // locking the tab for a second, so keep the frames coming until it is
      // done. Each one shows the interactive filter's result; the last one swaps
      // in the finished pass. `schedule` is idempotent, so this cannot stack up.
      if (renderer.isDenoisePending()) {
        schedule()
      }
    }
    // Expose the latest draw so live brush painting can force a redraw (painting
    // changes no React state, so the effect alone wouldn't re-run).
    drawRef.current = draw

    // Measure the last developed frame for the histogram. `image` is the same
    // frame that was just uploaded, so its dimensions match the render target.
    readHistogramRef.current = () => {
      const activeRenderer = rendererRef.current
      if (activeRenderer === null || image === null || showOriginal) return
      const preview = activeRenderer.readDevelopedPreview(256, 256)
      if (preview === null) return
      const scale = Math.min(1, 256 / image.width, 256 / image.height)
      const previewWidth = Math.max(1, Math.round(image.width * scale))
      const previewHeight = Math.max(1, Math.round(image.height * scale))
      publishHistogram(histogramFromRgba(preview, previewWidth, previewHeight))
    }

    const schedule = () => {
      if (frame === 0) {
        frame = requestAnimationFrame(draw)
      }
    }
    scheduleRef.current = schedule

    schedule()
    return () => {
      if (frame !== 0) {
        cancelAnimationFrame(frame)
      }
    }
    // `maskAlphas` is a stable ref-backed Map, so it never fires this effect on
    // its own: `masks` (via each mask's `version`) is what signals a new alpha.
  }, [image, adjustments, curves, masks, maskAlphas, cropRegion, view, cropping, overlayMaskId, orientation, showOriginal, geometry, highlightClipping, shadowClipping])

  useEffect(() => {
    rendererRef.current?.setHighlightClipping(highlightClipping)
    rendererRef.current?.setShadowClipping(shadowClipping)
    viewOnlyRef.current = true
    scheduleRef.current()
  }, [highlightClipping, shadowClipping])

  // Cancel a queued readback when the canvas goes away, so its callback cannot
  // publish after unmount.
  useEffect(() => () => {
    if (histogramTimerRef.current !== 0) {
      window.clearTimeout(histogramTimerRef.current)
      histogramTimerRef.current = 0
    }
    if (brushCursorFrameRef.current !== 0) {
      cancelAnimationFrame(brushCursorFrameRef.current)
      brushCursorFrameRef.current = 0
    }
  }, [])

  // One ResizeObserver for the canvas' whole lifetime. Re-creating it inside the
  // draw effect above meant every pan/zoom produced a fresh observation, whose
  // mandatory initial callback scheduled an extra frame — doubling the composite
  // work during a drag. The draw effect already schedules whenever the view
  // changes, so the observer only has to nudge a redraw on a real layout resize.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) {
      return
    }
    const observer = new ResizeObserver(() => scheduleRef.current())
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [])

  // Drop a pan frame still queued when the canvas goes away, so the callback
  // cannot touch state after unmount.
  useEffect(() => () => {
    if (panFrameRef.current !== 0) {
      cancelAnimationFrame(panFrameRef.current)
      panFrameRef.current = 0
    }
  }, [])

  // Backdrop for the corners a free-angle rotation uncovers: whatever is painted
  // behind the canvas (the Mantine body colour) so the letterbox reads as a mat,
  // not a hole. Read from the DOM rather than hardcoded, so it tracks whatever
  // the theme says the page is.
  //
  // Keyed on the colour scheme, and it has to be: read it once at startup and
  // the mat keeps the colour of the theme the canvas mounted under, so switching
  // to light leaves dark corners (and back). Placed after the redraw effect so
  // `drawRef` is already set on mount — a colour is not React state the renderer
  // watches, so the frame has to be asked for.
  useEffect(() => {
    // `rgb(26, 27, 30)` → 0..255 per channel, and setBackdrop takes 0..1: pass
    // them raw and every channel saturates, painting the corners white.
    const channels = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number)
    if (channels === undefined || channels.length < 3) {
      return
    }
    rendererRef.current?.setBackdrop(channels[0] / 255, channels[1] / 255, channels[2] / 255)
    drawRef.current()
  }, [colorScheme])

  // Promote the denoise to its slow, much better filter once the noise controls
  // stop moving.
  //
  // Keyed on the noise sliders alone, and that is the whole design. The denoise
  // depends on nothing else, and the renderer caches its result — so panning,
  // zooming or moving any other slider keeps whatever quality pass was last
  // computed instead of throwing it away and paying for it again. Only touching
  // noise drops back to the interactive filter, and only until the user lets go.
  const noiseSettings = `${adjustments.colorNoise}|${adjustments.luminanceNoise}|${adjustments.luminanceDetail}`
  const lastCommit = useRef(commitToken)
  useEffect(() => {
    const renderer = rendererRef.current
    if (renderer === null) {
      return
    }
    // A commit means the gesture is over — the slider was released, or Auto was
    // pressed, which has no gesture at all. There is no pause left to wait out,
    // so skip straight to the good filter. This is most of the perceived wait
    // after Auto: the pass itself takes about a second, and sitting out a
    // debounce that exists for dragging added nearly half of that again.
    const settled = commitToken !== lastCommit.current
    lastCommit.current = commitToken
    if (settled) {
      renderer.setDenoiseQuality('quality')
      return
    }

    // Mid-gesture: show the interactive filter and wait for the dragging to
    // stop. The timer is the fallback for every path that changes these sliders
    // without committing — a preset, a reset, an arrow key on a control that
    // does not report gesture end.
    renderer.setDenoiseQuality('preview')
    const settle = window.setTimeout(() => {
      rendererRef.current?.setDenoiseQuality('quality')
      drawRef.current()
    }, DENOISE_SETTLE_MS)
    return () => {
      window.clearTimeout(settle)
    }
  }, [noiseSettings, commitToken, image])

  // Zoom toward a point (in clip space, −1..1) by a scale factor, keeping the
  // content under that point fixed. Clip space matches the renderer's view
  // transform, so the cursor stays locked to the same pixel as the image scales.
  const zoomAtPoint = useCallback((cursorX: number, cursorY: number, factor: number) => {
    viewOnlyRef.current = true
    setView(v => {
      const newScale = clampZoom(v.scale * factor)
      return zoomViewAtPoint(v, cursorX, cursorY, newScale)
    })
    // `setView` is a `useState` setter reached through the context, so its
    // identity is stable; it is declared only to satisfy the exhaustive-deps rule.
  }, [setView])

  // Wheel-to-zoom. Registered natively (not via onWheel) so the listener can be
  // non-passive and preventDefault the page scroll while zooming.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) {
      return
    }
    const handleWheel = (e: WheelEvent) => {
      if (menuVisibleRef.current) return
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      // Cursor → clip space (origin at centre, Y up).
      const cursorX = ((e.clientX - rect.left) / rect.width) * 2 - 1
      const cursorY = 1 - ((e.clientY - rect.top) / rect.height) * 2
      const factor = e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP
      zoomAtPoint(cursorX, cursorY, factor)
    }
    canvas.addEventListener('wheel', handleWheel, { passive: false })
    return () => canvas.removeEventListener('wheel', handleWheel)
  }, [zoomAtPoint])

  // Quarter-turn spin. The WebGL orientation has already flipped, so the canvas
  // is showing the *final* frame upright. We fake the motion by starting the
  // wrapper a quarter turn back — where the old frame sat — and gliding it to 0.
  // A CW turn moved the image forward, so it starts a quarter CCW, and vice
  // versa. The resting state is always a plain `rotate(0)`, i.e. pixel-exact.
  //
  // The wrapper is container-shaped (not image-shaped), so a bare 90° turn would
  // stand its long side across the short side and spill out — which the clip then
  // eats unevenly, reading as a squash. A *uniform* down-scale to the fit factor
  // (short/long side) keeps the turned frame inside the box; being uniform, it
  // preserves the aspect, so the image spins and zooms but never distorts.
  useEffect(() => {
    const el = spinRef.current
    if (el === null || rotationSpin === null) {
      return
    }
    // `offset*` are the layout box, unaffected by any transform still on `el`.
    const fit = Math.min(el.offsetWidth, el.offsetHeight) / Math.max(el.offsetWidth, el.offsetHeight)
    const from = rotationSpin.direction === 'cw' ? -90 : 90
    el.style.transition = 'none'
    el.style.transform = `rotate(${from}deg) scale(${fit})`
    // Flush the start transform so the browser animates FROM it, not straight to 0.
    el.getBoundingClientRect()
    const frame = requestAnimationFrame(() => {
      el.style.transition = 'transform 220ms ease'
      el.style.transform = 'rotate(0deg) scale(1)'
    })
    return () => cancelAnimationFrame(frame)
  }, [rotationSpin])

  /**
   * What the canvas is currently showing: the full frame while the crop tool is
   * open (the overlay needs it), the committed crop otherwise. Mirrors the
   * `setCrop` call in the draw effect — the two must agree or the pointer maps
   * to a different pixel than the one under it.
   */
  const shownCrop = cropping ? null : cropRegion

  // Pointer position → image pixels, undoing the zoom/pan, the crop letterbox
  // and the orientation.
  const toImagePoint = (e: React.PointerEvent<HTMLCanvasElement>): MaskPoint | null => {
    if (image === null) return null
    const rect = e.currentTarget.getBoundingClientRect()
    return pointerToImagePoint(
      { x: e.clientX - rect.left, y: e.clientY - rect.top },
      rect.width, rect.height,
      image.width, image.height,
      shownCrop, view, orientation, geometry,
    )
  }

  // Pointer position → normalised [0,1] image coordinates, the units the object
  // prompt speaks (see `ObjectPrompt`). This is the *only* place the main thread
  // divides by the image size; the worker rescales from [0,1] on its side. A press
  // on the letterbox lands outside [0,1] and is left that way here — see below.
  const toPromptPointRaw = (e: React.PointerEvent<HTMLCanvasElement>): NormalizedPoint | null => {
    const point = toImagePoint(e);
    if (point === null || image === null) return null;
    return {
      x: point.x / image.width,
      y: point.y / image.height
    }
  }

  // The same, but rejecting anything outside the image: a click on the black bar
  // is not a click on the object's edge, so it adds no point. A box instead uses
  // the raw value and clamps — a drag that overshoots the frame still means
  // "enclose everything up to the edge".
  const toPromptPoint = (e: React.PointerEvent<HTMLCanvasElement>): NormalizedPoint | null => {
    const result = toPromptPointRaw(e)
    if (result === null) return null

    if((result.x < 0 || result.x > 1) || (result.y < 0 || result.y > 1))
      return null; // click outside the image

    return result;
  }

  /** The prompt the active object mask carries right now, never null. */
  const currentPrompt = (): ObjectPrompt =>
    masks.find((m) => m.id === objectMaskId)?.prompt ?? EMPTY_OBJECT_PROMPT

  /** Brush radius in image pixels, from the live tool size. */
  const brushRadius = (): number =>
    image === null ? 0 : brushRadiusPx(brush.size, image.width, image.height)

  // Updates the brush cursor ring: converts the image-space radius to CSS px via
  // the same display scale the painting uses, so the ring matches what it paints.
  const updateBrushCursor = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (image === null) return
    const rect = e.currentTarget.getBoundingClientRect()
    updateBrushCursorAt(e.clientX - rect.left, e.clientY - rect.top, rect)
  }

  const updateBrushCursorAt = (x: number, y: number, rect: DOMRect): void => {
    if (image === null) return
    brushCursorPositionRef.current = { x, y }
    const scale = displayScale(image.width, image.height, rect.width, rect.height, shownCrop, view)
    brushCursorPendingRef.current = {
      x,
      y,
      d: brushRadius() * 2 * scale,
    }
    if (brushCursorFrameRef.current === 0) {
      brushCursorFrameRef.current = requestAnimationFrame(() => {
        brushCursorFrameRef.current = 0
        if (brushCursorPendingRef.current !== null) setBrushCursor(brushCursorPendingRef.current)
      })
    }
  }

  const clearBrushCursor = (): void => {
    if (brushCursorFrameRef.current !== 0) {
      cancelAnimationFrame(brushCursorFrameRef.current)
      brushCursorFrameRef.current = 0
    }
    brushCursorPendingRef.current = null
    brushCursorPositionRef.current = null
    setBrushCursor(null)
  }

  // Keyboard brush-size changes update React state without a pointer event.
  // Recompute the ring around its last known position so it responds at once.
  useEffect(() => {
    const position = brushCursorPositionRef.current
    const canvas = canvasRef.current
    if (brushMaskId === null || position === null || canvas === null) return
    updateBrushCursorAt(position.x, position.y, canvas.getBoundingClientRect())
  }, [brush.size, brushMaskId, image, shownCrop, view])

  // Applies all the pan accumulated since the last frame in one React update.
  // Cancels a scheduled frame first, so the pointerup path can flush the tail
  // synchronously instead of leaving the last few pixels for a frame that would
  // run after the drag has ended.
  const flushPan = () => {
    if (panFrameRef.current !== 0) {
      cancelAnimationFrame(panFrameRef.current)
      panFrameRef.current = 0
    }
    const pending = panPendingRef.current
    panPendingRef.current = null
    // A frame queued just before the menu opened must not move the image.
    if (menuVisibleRef.current) return
    if (pending === null || (pending.dx === 0 && pending.dy === 0)) return
    viewOnlyRef.current = true
    setView(v => ({ ...v, offsetX: v.offsetX + pending.dx, offsetY: v.offsetY + pending.dy }))
  }
  flushPanRef.current = flushPan

  // Middle-button drag pans on the capture phase of the whole viewport, so it
  // works even when the press lands on a mask overlay handle. Those handles call
  // `stopPropagation` and capture the pointer for their own left-button drag,
  // and they are siblings of the canvas, so the canvas would never see the
  // press. Intercepting here both keeps the gesture available in every tool and
  // stops a handle from starting a mask edit on the middle button. `stopPropagation`
  // in the capture phase also means the canvas' own handlers do not run twice.
  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const viewport = canvas.closest<HTMLElement>('.stage-viewport')
    if (viewport === null || viewport === canvas) return

    const onDownCapture = (e: PointerEvent) => {
      if (e.button !== 1 || menuVisibleRef.current) return
      e.preventDefault()
      e.stopPropagation()
      panOwnerRef.current = 'viewport'
      panRef.current = { x: e.clientX, y: e.clientY }
      viewport.setPointerCapture(e.pointerId)
    }

    const onMove = (e: PointerEvent) => {
      if (panOwnerRef.current !== 'viewport') return
      const start = panRef.current
      if (start === null) return
      e.preventDefault()
      const rect = canvas.getBoundingClientRect()
      const dx = ((e.clientX - start.x) / rect.width) * 2
      const dy = -((e.clientY - start.y) / rect.height) * 2
      panRef.current = { x: e.clientX, y: e.clientY }
      const pending = panPendingRef.current ?? { dx: 0, dy: 0 }
      pending.dx += dx
      pending.dy += dy
      panPendingRef.current = pending
      if (panFrameRef.current === 0) {
        panFrameRef.current = requestAnimationFrame(flushPanRef.current)
      }
    }

    const onUp = (e: PointerEvent) => {
      if (panOwnerRef.current !== 'viewport') return
      flushPanRef.current()
      panOwnerRef.current = null
      panRef.current = null
      if (viewport.hasPointerCapture(e.pointerId)) {
        viewport.releasePointerCapture(e.pointerId)
      }
    }

    viewport.addEventListener('pointerdown', onDownCapture, true)
    viewport.addEventListener('pointermove', onMove)
    viewport.addEventListener('pointerup', onUp)
    viewport.addEventListener('pointercancel', onUp)
    return () => {
      viewport.removeEventListener('pointerdown', onDownCapture, true)
      viewport.removeEventListener('pointermove', onMove)
      viewport.removeEventListener('pointerup', onUp)
      viewport.removeEventListener('pointercancel', onUp)
    }
  }, [])

  // Drag paints the active brush mask, defines the active gradient, or pans.
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    // A right-click opens the menu; it must never arm a drag or capture the
    // pointer, or the menu overlay would keep feeding moves to this handler.
    if (isContextMenuVisible) return
    // Middle-button drag pans the view regardless of the active mask tool. It
    // has to be checked before the left-button guard below: otherwise
    // TypeScript narrows `e.button` to `0` and this comparison becomes
    // impossible. Panning is navigation, so it takes precedence over painting.
    // In practice the viewport capture listener above handles this; this branch
    // remains the fallback when that listener is not installed.
    if (e.button === 1) {
      e.preventDefault()
      panOwnerRef.current = 'canvas'
      panRef.current = { x: e.clientX, y: e.clientY }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }

    if (e.button !== 0) return
    if (brushMaskId !== null && image !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      const started = { radius: brushRadius(), hardness: brush.hardness, mode: brush.mode }
      strokeRef.current = { points: [p], last: p, ...started }
      updateBrushCursor(e)
      // Stamp a dot on press so a plain click still marks the mask.
      rendererRef.current?.paintSegment(brushMaskId, p, p, started.radius, started.hardness, started.mode)
      scheduleRef.current()
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (gradientMaskId !== null && image !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      // Anchor = full-effect point (p1); the release point becomes p2.
      gradientAnchorRef.current = p
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (radialMaskId !== null && image !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      // Anchor = ellipse centre; the drag delta becomes the semi-axes.
      radialAnchorRef.current = p
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    if (objectMaskId !== null && image !== null) {
      const n = toPromptPoint(e)
      // A press on the letterbox arms nothing — and deliberately does not pan
      // either, so the gesture stays predictable while the tool is open.
      if (n === null) return
      const rect = e.currentTarget.getBoundingClientRect()
      objectDragRef.current = {
        anchor: n,
        screen: { x: e.clientX - rect.left, y: e.clientY - rect.top },
        moved: false,
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      return
    }
    panOwnerRef.current = 'canvas'
    panRef.current = { x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isContextMenuVisible) return

    const start = panRef.current;
    if (start !== null) {
      const rect = e.currentTarget.getBoundingClientRect()
      const dx = ((e.clientX - start.x) / rect.width) * 2
      const dy = -((e.clientY - start.y) / rect.height) * 2
      panRef.current = { x: e.clientX, y: e.clientY }

      const pending = panPendingRef.current ?? { dx: 0, dy: 0 }
      pending.dx += dx
      pending.dy += dy
      panPendingRef.current = pending

      if (panFrameRef.current === 0) {
        panFrameRef.current = requestAnimationFrame(flushPan)
      }
      return
    }

    if (brushMaskId !== null) updateBrushCursor(e)
    const stroke = strokeRef.current
    if (stroke !== null && brushMaskId !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      rendererRef.current?.paintSegment(brushMaskId, stroke.last, p, stroke.radius, stroke.hardness, stroke.mode)
      stroke.points.push(p)
      stroke.last = p
      // Pointer events can arrive faster than the display refreshes. The mask
      // target is updated for every segment, while the expensive full render is
      // coalesced to at most one frame per refresh.
      scheduleRef.current()
      return
    }
    const anchor = gradientAnchorRef.current
    if (anchor !== null && gradientMaskId !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      // Live update through the store; no commit yet (still dragging). `masks` is
      // a draw-effect dependency, so this repaints for free.
      setMaskGradient(gradientMaskId, { x1: anchor.x, y1: anchor.y, x2: p.x, y2: p.y })
      return
    }
    const radialAnchor = radialAnchorRef.current
    if (radialAnchor !== null && radialMaskId !== null) {
      const p = toImagePoint(e)
      if (p === null) return
      // Semi-axes grow symmetrically about the anchored centre; start axis-aligned
      // with a mid feather (the overlay handles rotation/feather afterwards).
      setMaskRadial(radialMaskId, {
        cx: radialAnchor.x, cy: radialAnchor.y,
        rx: Math.max(1, Math.abs(p.x - radialAnchor.x)),
        ry: Math.max(1, Math.abs(p.y - radialAnchor.y)),
        rotation: 0,
        feather: 0.5,
      })
      return
    }
    const objectDrag = objectDragRef.current
    if (objectDrag !== null && objectMaskId !== null) {
      const rect = e.currentTarget.getBoundingClientRect()
      const x = e.clientX - rect.left
      const y = e.clientY - rect.top
      // Below the threshold the press is still a click-in-progress: no band yet,
      // or every click would flash a one-pixel rectangle.
      if (!objectDrag.moved && Math.hypot(x - objectDrag.screen.x, y - objectDrag.screen.y) < OBJECT_DRAG_THRESHOLD) {
        return
      }
      objectDrag.moved = true
      setObjectBand({
        x: Math.min(x, objectDrag.screen.x),
        y: Math.min(y, objectDrag.screen.y),
        w: Math.abs(x - objectDrag.screen.x),
        h: Math.abs(y - objectDrag.screen.y),
      })
      return
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isContextMenuVisible) {
      // The menu took over the gesture; drop it instead of committing a stroke
      // or a pan the user no longer intended.
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
      panRef.current = null
      panPendingRef.current = null
      panOwnerRef.current = null
      strokeRef.current = null
      gradientAnchorRef.current = null
      radialAnchorRef.current = null
      objectDragRef.current = null
      setObjectBand(null)
      clearBrushCursor()
      return
    }
    const stroke = strokeRef.current
    if (stroke !== null && brushMaskId !== null) {
      // Commit the whole stroke as one undo step; the renderer rebuilds the mask
      // from it on the next frame (reproducing exactly what was live-painted).
      addBrushStroke(brushMaskId, {
        points: stroke.points,
        radius: stroke.radius,
        hardness: stroke.hardness,
        mode: stroke.mode,
      })
      commit()
      strokeRef.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
      return
    }
    if (gradientAnchorRef.current !== null) {
      // One undo step per drag. The store already holds the final ramp from the
      // last pointermove; just checkpoint it.
      commit()
      gradientAnchorRef.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
      return
    }
    if (radialAnchorRef.current !== null) {
      // One undo step per drag; the store already holds the final ellipse.
      commit()
      radialAnchorRef.current = null
      e.currentTarget.releasePointerCapture(e.pointerId)
      return
    }
    const objectDrag = objectDragRef.current
    if (objectDrag !== null && objectMaskId !== null) {
      objectDragRef.current = null
      setObjectBand(null)
      e.currentTarget.releasePointerCapture(e.pointerId)
      // One store call per gesture, then one undo step: the prompt is always sent
      // whole, and `setObjectPrompt` re-segments and discards stale answers.
      if (objectDrag.moved) {
        const end = toPromptPointRaw(e)
        if (end === null) return
        const box = promptBoxFromCorners(objectDrag.anchor, end)
        // A degenerate box selects nothing; drop it rather than confuse the model.
        if (box.x0 === box.x1 || box.y0 === box.y1) return
        setObjectPrompt(objectMaskId, { ...currentPrompt(), box })
      } else {
        const n = toPromptPoint(e)
        if (n === null) return
        // Shift-click carves the selection back: this pixel is *not* the object.
        setObjectPrompt(objectMaskId, withPromptPoint(currentPrompt(), n, e.shiftKey ? 0 : 1))
      }
      commit()
      return
    }
    flushPan()
    panOwnerRef.current = null
    panRef.current = null
    e.currentTarget.releasePointerCapture(e.pointerId)
  }

  // Back to how the photo opened: sliders, curves, crop, orientation, geometry
  // and the fitted view. The ratio goes with the crop — leave it behind and the next
  // crop the user drags is still locked to a 16:9 they thought they had undone.
  const resetSettings = () => {
    resetAdjustements();
    resetCurves();
    clearCrop();
    setCropRatio('Original');
    setCropOrientation('landscape');
    closeResetDialog();
    setView(IDENTITY_VIEW);
    resetOrientation();
    resetGeometry();
    masks.forEach(({ id }) => removeMask(id));
    // Last, and it has to be last: COMMIT snapshots whatever the dispatches
    // above left behind. Without it the history's checkpoint stays on the
    // pre-reset photo, so the reset is not undoable and the next commit files
    // the stale checkpoint as if it were the state the user came from.
    commit();
  }

  return <>
  {/* Outer box clips the quarter-turn overshoot so the spin never spills over
      the surrounding panels; the inner wrapper is what actually rotates. */}
  <div style={{ width: '100%', height: '100%', overflow: 'hidden' }}>
      <div ref={spinRef} style={{ width: '100%', height: '100%' }}>
     <canvas onContextMenu={showContextMenu(buildActivePhotoContextMenu())}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={clearBrushCursor}
      onDoubleClick={() => { if (!isContextMenuVisible) setView(IDENTITY_VIEW) }}
      ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', cursor: brushMaskId !== null ? 'none' : gradientMaskId !== null || radialMaskId !== null || objectMaskId !== null ? 'crosshair' : 'default' }} />

    </div>
  </div>
   
    <DropOverlay imageLoaded={image !== null} onDropFile={handleDropFile} />


    {brushMaskId !== null && brushCursor !== null && (
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: brushCursor.x,
          top: brushCursor.y,
          width: brushCursor.d,
          height: brushCursor.d,
          transform: 'translate(-50%, -50%)',
          borderRadius: '50%',
          // Erasing is the one gesture that destroys work, so the ring says which
          // mode is armed before the drag rather than after it: dashed and red.
          border:
            brush.mode === 'erase'
              ? '1px dashed rgba(255,120,120,0.95)'
              : '1px solid rgba(255,255,255,0.9)',
          boxShadow: '0 0 0 1px rgba(0,0,0,0.5)',
          pointerEvents: 'none',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span style={{ color: 'black', fontSize: 25, lineHeight: 1 }}>
          {brush.mode === 'add' ? '+' : '-'}
        </span>
      </div>
    )}
    {objectBand !== null && (
      <div
        aria-hidden
        style={{
          position: 'absolute',
          left: objectBand.x,
          top: objectBand.y,
          width: objectBand.w,
          height: objectBand.h,
          border: '1px dashed rgba(255,255,255,0.95)',
          boxShadow: '0 0 0 1px rgba(0,0,0,0.5)',
          pointerEvents: 'none',
        }}
      />
    )}
    <ConfirmDialog
      opened={resetDialogOpen}
      onClose={closeResetDialog}
      onConfirm={() => resetSettings()}
      title={t('confirm.resetTitle')}
      message={t('confirm.resetMessage')}
      confirmLabel={t('confirm.reset')}
      cancelLabel={t('confirm.cancel')}
      confirmColor="red"
    />
  </>
}

