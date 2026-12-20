import { createProgram, createRenderTarget, deleteRenderTarget, supportsHalfFloatTargets } from './glContext'
import type { RenderTarget } from './glContext'
import {
  BLUR_FRAGMENT_SHADER,
  BRUSH_FRAGMENT_SHADER,
  BRUSH_VERTEX_SHADER,
  AMOUNT_MAP_FRAGMENT_SHADER,
  AMOUNT_MAP_RANGE,
  PYRAMID_MERGE_FRAGMENT_SHADER,
  CLARITY_FRAGMENT_SHADER,
  DENOISE_FRAGMENT_SHADER,
  DOWNSAMPLE_FRAGMENT_SHADER,
  FRAGMENT_SHADER,
  NLM_ACCUMULATE_FRAGMENT_SHADER,
  NLM_DISTANCE_FRAGMENT_SHADER,
  NLM_RESOLVE_FRAGMENT_SHADER,
  GRADIENT_FRAGMENT_SHADER,
  GRADIENT_VERTEX_SHADER,
  MASK_FRAGMENT_SHADER,
  RADIAL_FRAGMENT_SHADER,
  VERTEX_SHADER,
} from './shaders'
import type { CropRegion } from '../image'
import {
  CHROMA_EDGE_SIGMA,
  COLOR_PYRAMID_MAX_LEVELS,
  COLOR_PYRAMID_RADIUS,
  denoiseParams,
  lumaShapeCurve,
  pyramidSize,
  type DenoiseParams,
} from '../noise'
import type { NoiseEstimate } from '../noiseEstimate'
import {
  NLM_PYRAMID_LEVELS,
  NLM_SEARCH_RADIUS,
  nlmChunkSize,
  nlmLevelSigma,
  nlmOffsets,
  nlmParams,
} from '../nlm'
import { IDENTITY_GEOMETRY, type Geometry } from '../geometry'
import { IDENTITY_ORIENTATION, uvTransform, type Orientation } from '../rotation'
import { MASK_TONE_KEYS, type BrushMode, type BrushStroke, type GradientLine, type Mask, type MaskPoint, type RadialShape } from '../masks'
import type { MaskAlpha, MaskAlphaCache } from '../segmentation/types'
import { colorMixerAdjustment } from '../adjustments'

/**
 * The per-frame adjustment values the shader needs, already defaulted (no
 * `undefined`). The host component reads these from the store and fills any
 * missing slider with its zero value before handing them over.
 */
export interface RenderAdjustments {
  /** Exposure in stops; `rgb *= 2^exposure`. */
  exposure: number
  /** Contrast in [-100, 100]; scales rgb around the 0.5 pivot. */
  contrast: number
  /** Highlights in [-100, 100]; luma-masked offset on bright zones. */
  highlights: number
  /** Shadows in [-100, 100]; luma-masked offset on dark zones. */
  shadows: number
  /** Whites in [-100, 100]; luma-masked offset on the brightest extreme. */
  whites: number
  /** Blacks in [-100, 100]; luma-masked offset on the darkest extreme. */
  blacks: number
  /** Temperature in [-100, 100]; blue↔amber channel gains (multiplicative). */
  temperature: number
  /** Tint in [-100, 100]; green↔magenta green-channel gain (multiplicative). */
  tint: number
  /** Vibrance in [-100, 100]; saturation weighted toward muted pixels. */
  vibrance: number
  /** Saturation in [-100, 100]; uniform luma↔color blend. */
  saturation: number
  /** Shadow-zone tint hue in degrees [0, 360]. Inert while its saturation is 0. */
  gradeShadowHue: number
  /** Shadow-zone tint strength in [0, 100]; 0 leaves the zone untinted. */
  gradeShadowSat: number
  /** Shadow-zone brightness in [-100, 100]; weighted offset, works with no tint. */
  gradeShadowLum: number
  /** Midtone-zone tint hue in degrees [0, 360]. */
  gradeMidHue: number
  /** Midtone-zone tint strength in [0, 100]. */
  gradeMidSat: number
  /** Midtone-zone brightness in [-100, 100]. */
  gradeMidLum: number
  /** Highlight-zone tint hue in degrees [0, 360]. */
  gradeHighHue: number
  /** Highlight-zone tint strength in [0, 100]. */
  gradeHighSat: number
  /** Highlight-zone brightness in [-100, 100]. */
  gradeHighLum: number
  /** Zone blending in [0, 100]; how much the three grading zones overlap. Neutral at 50. */
  gradeBlending: number
  /** Zone balance in [-100, 100]; shifts the midpoint between shadows and highlights. */
  gradeBalance: number
  /** Sharpness in [-5, 5]; unsharp-mask amount on luma (negatives soften). */
  sharpness: number
  /** Threshold in [-100, 100]; dead-band that spares sub-threshold detail from the sharpen. */
  threshold: number
  /** Clarity in [-5, 5]; large-radius midtone local-contrast (negatives soften). */
  clarity: number
  /** Dehaze in [-5, 5]; removes atmospheric haze (negatives add it). */
  dehaze: number
  /** Texture in [-5, 5]; small-radius fine-detail local-contrast (negatives soften). */
  texture: number
  /** Colour noise in [0, 100]; chroma denoise before the pipeline (0 = off, and the pass skips). */
  colorNoise: number
  /** Luminance noise in [0, 100]; edge-preserving bilateral on luma (0 = off). */
  luminanceNoise: number
  /** Luminance detail in [0, 100]; how much detail the luma filter gives back (100 = all of it). */
  luminanceDetail: number
  /** Vignette in [-100, 100]; post-crop edge shading. Negative darkens, as in Lightroom. */
  vignette: number
  /** Vignette midpoint in [0, 100]; where the falloff starts (0 = near the centre). */
  vignetteMidpoint: number
  /** Vignette feather in [0, 100]; softness of the falloff (0 = hard edge). */
  vignetteFeather: number
  /** Grain in [0, 100]; film-grain amount (0 = off, and the pass skips it). */
  grain: number
  /** Grain size in [0, 100]; cell size as a fraction of the frame (0 = fine). */
  grainSize: number
  /** Grain roughness in [0, 100]; how clumped the grain is (0 = even). */
  grainRoughness: number
  template: number
  // Colour mixer: one flat triple per hue-wedge channel, named like the wheel
  // (`mixRedHue/Sat/Lum`, `mixOrangeHue/Sat/Lum`, …). Flattened so the map of
  // `number`s the store hands over (and `toRenderAdjustments` completes) needs no
  // special case; the renderer gathers them into the shader's vec3 array.
  mixRedHue: number
  mixRedSat: number
  mixRedLum: number
  mixOrangeHue: number
  mixOrangeSat: number
  mixOrangeLum: number
  mixYellowHue: number
  mixYellowSat: number
  mixYellowLum: number
  mixGreenHue: number
  mixGreenSat: number
  mixGreenLum: number
  mixCyanHue: number
  mixCyanSat: number
  mixCyanLum: number
  mixBlueHue: number
  mixBlueSat: number
  mixBlueLum: number
  mixPurpleHue: number
  mixPurpleSat: number
  mixPurpleLum: number
  mixMagentaHue: number
  mixMagentaSat: number
  mixMagentaLum: number
}

/**
 * Smallest side a chroma pyramid level may have before it stops being built.
 *
 * Below roughly this, a level is narrower than the blur that would run on it:
 * every tap clamps to the same few edge texels, so the pass costs its full price
 * and returns something between "nothing" and "the average of the image". The
 * levels are dropped instead, and a small enough thumbnail simply runs the
 * full-resolution pass alone.
 */
const MIN_PYRAMID_SIZE = 2 * COLOR_PYRAMID_RADIUS

/**
 * How hard the denoise is allowed to work.
 *
 * `preview` is the separable bilateral: cheap enough to keep up with a dragging
 * slider, and limited by what a per-pixel comparison can tell about noise.
 * `quality` swaps the luminance half for non-local means, which removes far more
 * noise for far more work — the trade a desktop raw developer makes when its
 * denoise takes a few seconds. The chroma half is the same either way; it is
 * already as good as it needs to be, and it is not what costs.
 *
 * The caller decides when each is appropriate: the editor shows `preview` while
 * a control is moving and promotes to `quality` once it settles, and the export
 * never uses anything but `quality`.
 */
export type DenoiseQuality = 'preview' | 'quality'

/** The candidate neighbours the quality pass searches, built once. */
const NLM_OFFSETS = nlmOffsets(NLM_SEARCH_RADIUS)

/** Channel mask for the colour pyramid: correct Cb and Cr, never brightness. */
const CHROMA_CHANNELS = [0, 1, 1] as const
/** Channel mask for the luminance pyramid: correct Y, never colour. */
const LUMA_CHANNELS = [1, 0, 0] as const

/**
 * Owns the WebGL2 resources for the editor pipeline: the program, the geometry
 * (a single full-screen quad) and the image texture. The React layer feeds it
 * the decoded image and the current adjustment values and asks it to draw.
 *
 * The renderer never reads from the store directly; it is a thin, imperative
 * wrapper so the pipeline can grow (more uniforms, passes) without touching the
 * component that hosts it. Curve math stays in the React layer: the host compiles
 * the curves into a flat LUT buffer and hands it over via `uploadCurves`.
 */
export class WebGLRenderer {
  private readonly gl: WebGL2RenderingContext
  private readonly program: WebGLProgram
  private readonly vao: WebGLVertexArrayObject
  private readonly buffer: WebGLBuffer
  private readonly texture: WebGLTexture
  // 256×4 R8 tone-curve LUT (one row per channel: master rgb, red, green, blue).
  // Re-uploaded only when the curves change, sampled by the pipeline program.
  private readonly curveLut: WebGLTexture
  private readonly uScale: WebGLUniformLocation | null
  private readonly uFlipV: WebGLUniformLocation | null
  private readonly uImage: WebGLUniformLocation | null
  private readonly uCurveLut: WebGLUniformLocation | null
  private readonly uExposure: WebGLUniformLocation | null
  private readonly uContrast: WebGLUniformLocation | null
  private readonly uHighlights: WebGLUniformLocation | null
  private readonly uShadows: WebGLUniformLocation | null
  private readonly uWhites: WebGLUniformLocation | null
  private readonly uBlacks: WebGLUniformLocation | null
  private readonly uTemperature: WebGLUniformLocation | null
  private readonly uTint: WebGLUniformLocation | null
  private readonly uVibrance: WebGLUniformLocation | null
  private readonly uSaturation: WebGLUniformLocation | null
  private readonly uTemplate: WebGLUniformLocation | null
  // One vec3 per zone — (hue, saturation, luminance) — rather than nine floats:
  // a third of the locations, and it keeps one zone's controls together.
  private readonly uGradeShadow: WebGLUniformLocation | null
  private readonly uGradeMid: WebGLUniformLocation | null
  private readonly uGradeHigh: WebGLUniformLocation | null
  private readonly uGradeBlending: WebGLUniformLocation | null
  private readonly uGradeBalance: WebGLUniformLocation | null
  // Colour mixer: one vec3 per channel. A single location — `getUniformLocation`
  // for an array returns the first element, and `uniform3fv` writes the rest.
  private readonly uMixer: WebGLUniformLocation | null
  private readonly uTexel: WebGLUniformLocation | null
  private readonly uSharpness: WebGLUniformLocation | null
  private readonly uThreshold: WebGLUniformLocation | null

  // Second program: the final composite to the canvas — applies clarity by
  // combining the developed image with its blur. Uniform locations are distinct
  // from the pipeline program's (locations are per-program).
  private readonly clarityProgram: WebGLProgram
  private readonly uClarityScale: WebGLUniformLocation | null
  private readonly uClarityFlipV: WebGLUniformLocation | null
  private readonly uClarityDeveloped: WebGLUniformLocation | null
  private readonly uClarityBlur: WebGLUniformLocation | null
  private readonly uClarityBlurSmall: WebGLUniformLocation | null
  private readonly uClarity: WebGLUniformLocation | null
  private readonly uHighlightClipping: WebGLUniformLocation | null
  private highlightClipping = false
  private readonly uShadowClipping: WebGLUniformLocation | null
  private shadowClipping = false
  private readonly uUvMatrix: WebGLUniformLocation | null
  private readonly uUvCenter: WebGLUniformLocation | null
  private readonly uGeometry: WebGLUniformLocation | null
  private readonly uLensK1: WebGLUniformLocation | null
  private readonly uLensScale: WebGLUniformLocation | null
  private readonly uClarityOffset: WebGLUniformLocation | null
  private readonly uDehaze: WebGLUniformLocation | null
  private readonly uTexture: WebGLUniformLocation | null
  private readonly uVignette: WebGLUniformLocation | null
  private readonly uVignetteMid: WebGLUniformLocation | null
  private readonly uVignetteFeather: WebGLUniformLocation | null
  private readonly uFrameAspect: WebGLUniformLocation | null
  private readonly uBackdrop: WebGLUniformLocation | null
  private readonly uGrain: WebGLUniformLocation | null
  private readonly uGrainSize: WebGLUniformLocation | null
  private readonly uGrainRoughness: WebGLUniformLocation | null
  private readonly uOverlayMask: WebGLUniformLocation | null
  private readonly uOverlay: WebGLUniformLocation | null
  private readonly uOverlayInvert: WebGLUniformLocation | null
  private readonly uAmountMapTex: WebGLUniformLocation | null
  private readonly uUseAmountMap: WebGLUniformLocation | null
  private readonly uAmountRange: WebGLUniformLocation | null

  // Third program: one 1D Gaussian pass, run twice (H then V) for a separable blur.
  private readonly blurProgram: WebGLProgram
  private readonly uBlurScale: WebGLUniformLocation | null
  private readonly uBlurFlipV: WebGLUniformLocation | null
  private readonly uBlurSource: WebGLUniformLocation | null
  private readonly uBlurDirection: WebGLUniformLocation | null
  private readonly uBlurRadius: WebGLUniformLocation | null

  // Fourth program: noise reduction, one 1D pass run twice (H then V). A sibling
  // of the blur, but it runs two filters off one set of fetches: a wide Gaussian
  // on chroma and an edge-preserving bilateral on luma.
  private readonly denoiseProgram: WebGLProgram
  private readonly uDenoiseScale: WebGLUniformLocation | null
  private readonly uDenoiseFlipV: WebGLUniformLocation | null
  private readonly uDenoiseSource: WebGLUniformLocation | null
  private readonly uDenoiseOriginal: WebGLUniformLocation | null
  private readonly uDenoiseDirection: WebGLUniformLocation | null
  private readonly uDenoiseColorRadius: WebGLUniformLocation | null
  private readonly uDenoiseLumaRadius: WebGLUniformLocation | null
  private readonly uDenoiseEdgeSigma: WebGLUniformLocation | null
  private readonly uDenoiseLumaSigmaRange: WebGLUniformLocation | null
  private readonly uDenoiseDetail: WebGLUniformLocation | null
  private readonly uDenoiseFinal: WebGLUniformLocation | null
  private readonly uDenoiseLumaShape: WebGLUniformLocation | null

  // Fifth and sixth programs: the chroma pyramid's two halves — shrink a level,
  // and fold a cleaned level back into the one above it.
  private readonly downsampleProgram: WebGLProgram
  private readonly uDownsampleScale: WebGLUniformLocation | null
  private readonly uDownsampleFlipV: WebGLUniformLocation | null
  private readonly uDownsampleSource: WebGLUniformLocation | null
  private readonly uDownsampleTexel: WebGLUniformLocation | null

  private readonly mergeProgram: WebGLProgram
  private readonly uMergeScale: WebGLUniformLocation | null
  private readonly uMergeFlipV: WebGLUniformLocation | null
  private readonly uMergeFine: WebGLUniformLocation | null
  private readonly uMergeCoarseClean: WebGLUniformLocation | null
  private readonly uMergeCoarseNoisy: WebGLUniformLocation | null
  private readonly uMergeChannels: WebGLUniformLocation | null

  // The quality pass: non-local means over luminance, in three programs — one
  // candidate's half-distance, its weighted contribution, and the final divide.
  private readonly nlmDistanceProgram: WebGLProgram
  private readonly uNlmDistScale: WebGLUniformLocation | null
  private readonly uNlmDistFlipV: WebGLUniformLocation | null
  private readonly uNlmDistSource: WebGLUniformLocation | null
  private readonly uNlmDistShift: WebGLUniformLocation | null
  private readonly uNlmDistTexel: WebGLUniformLocation | null

  private readonly nlmAccumulateProgram: WebGLProgram
  private readonly uNlmAccScale: WebGLUniformLocation | null
  private readonly uNlmAccFlipV: WebGLUniformLocation | null
  private readonly uNlmAccDistance: WebGLUniformLocation | null
  private readonly uNlmAccSource: WebGLUniformLocation | null
  private readonly uNlmAccAccum: WebGLUniformLocation | null
  private readonly uNlmAccShift: WebGLUniformLocation | null
  private readonly uNlmAccTexel: WebGLUniformLocation | null
  private readonly uNlmAccSigma: WebGLUniformLocation | null
  private readonly uNlmAccH: WebGLUniformLocation | null
  private readonly uNlmAccLumaShape: WebGLUniformLocation | null

  private readonly nlmResolveProgram: WebGLProgram
  private readonly uNlmResScale: WebGLUniformLocation | null
  private readonly uNlmResFlipV: WebGLUniformLocation | null
  private readonly uNlmResAccum: WebGLUniformLocation | null
  private readonly uNlmResChroma: WebGLUniformLocation | null
  private readonly uNlmResOriginal: WebGLUniformLocation | null
  private readonly uNlmResDetail: WebGLUniformLocation | null

  // Fifth program: the per-mask local-adjustment pass. Reads the current
  // developed image + a mask's alpha and blends the mask's tone/colour delta
  // over it. Shares the pipeline VAO (full-screen quad) and vertex shader.
  private readonly maskProgram: WebGLProgram
  private readonly uMaskScale: WebGLUniformLocation | null
  private readonly uMaskOffset: WebGLUniformLocation | null
  private readonly uMaskFlipV: WebGLUniformLocation | null
  private readonly uMaskImage: WebGLUniformLocation | null
  private readonly uMaskTex: WebGLUniformLocation | null
  private readonly uMaskInvert: WebGLUniformLocation | null
  private readonly maskAdjLoc: Record<string, WebGLUniformLocation | null>

  // Sixth program: the local-contrast amount map. Accumulates the global texture
  // slider plus each mask's own into a per-pixel value the composite reads.
  private readonly amountProgram: WebGLProgram
  private readonly uAmountScale: WebGLUniformLocation | null
  private readonly uAmountFlipV: WebGLUniformLocation | null
  private readonly uAmountMaskTex: WebGLUniformLocation | null
  private readonly uAmountValue: WebGLUniformLocation | null
  private readonly uAmountInvert: WebGLUniformLocation | null
  private readonly uAmountUseMask: WebGLUniformLocation | null

  // Seventh program: the brush stamp. Draws soft discs into a mask's alpha target,
  // union-blended to paint or reverse-blended to erase.
  private readonly brushProgram: WebGLProgram
  private readonly uBrushCenter: WebGLUniformLocation | null
  private readonly uBrushRadius: WebGLUniformLocation | null
  private readonly uBrushHardness: WebGLUniformLocation | null

  // Eighth program: the linear-gradient rasteriser. Fills a mask's alpha target
  // with a ramp described by two image-space points (full-effect and zero-effect
  // lines). Shares the full-screen quad VAO; no vertex uniforms.
  private readonly gradientProgram: WebGLProgram
  private readonly uGradP1: WebGLUniformLocation | null
  private readonly uGradP2: WebGLUniformLocation | null
  private readonly uGradImageSize: WebGLUniformLocation | null

  // Ninth program: the radial-gradient rasteriser. Fills a mask's alpha target
  // with an elliptical falloff (centre, semi-axes, rotation). Shares the
  // full-screen quad VAO and the gradient vertex shader; no vertex uniforms.
  private readonly radialProgram: WebGLProgram
  private readonly uRadCenter: WebGLUniformLocation | null
  private readonly uRadRadii: WebGLUniformLocation | null
  private readonly uRadRotation: WebGLUniformLocation | null
  private readonly uRadFeather: WebGLUniformLocation | null
  private readonly uRadImageSize: WebGLUniformLocation | null

  // Per-mask alpha targets, keyed by id, with the source version and AI brush
  // refinement key they were last rebuilt from.
  private readonly maskTargets = new Map<string, { target: RenderTarget; version: number; refinementKey: string }>()
  // Second developed target: the mask stacking passes ping-pong between the two.
  private developed2: RenderTarget | null = null
  // Crop and orientation are stored as source data rather than as ready-made
  // uniforms: they fold into a single transform that neither can build alone,
  // and either setter may be the one called last. `render` combines them.
  private cropRegion: CropRegion | null = null
  private cropImageSize: [number, number] | null = null
  private orientation: Orientation = IDENTITY_ORIENTATION
  // Lens and framing geometry, stored alongside them for the same reason: it is
  // the third input to the one transform the composite pass applies.
  private geometry: Geometry = IDENTITY_GEOMETRY
  // Colour behind the frame where the free-angle rotation uncovers the
  // letterbox corners. Matches the surrounding panel so the backdrop reads as a
  // mat, not a hole. Inert until a free angle is set: with angleDeg = 0 the
  // quad always stays inside the image, so nothing ever samples it.
  private backdrop: [number, number, number] = [0, 0, 0]

  // Interactive view (zoom/pan), applied to the final composite on top of the
  // letterbox. viewScale multiplies the fit-to-canvas scale; viewOffset pans the
  // result in clip space. Identity (1 / [0,0]) shows the whole image fitted.
  private viewScale = 1
  private viewOffset: [number, number] = [0, 0]

  // ── Blur-cache tracking ──
  // When only the view (pan/zoom) changes, the developed image, blurs, mask
  // stacking and amount map are all still valid from the previous frame. The
  // renderer can skip passes 0-3 and only re-run the composite with the new
  // view transform. `developedKey` captures the full pipeline input so we know
  // when the cache is stale.
  private developedKey: string | null = null
  // The render target holding the most recent fully-masked developed image.
  // Updated on every cache-miss frame; reused on view-only frames.
  private finalDeveloped: RenderTarget | null = null
  // Persistent tiny target the developed image is scaled into before a
  // histogram readback. Reusing it keeps a GPU stall from also paying for a
  // fresh texture/FBO allocation on every sample.
  private histogramTarget: RenderTarget | null = null

  // The developed image (tone/colour/details) rendered off-screen, so later
  // passes can sample it. Recreated whenever the image size changes.
  private developed: RenderTarget | null = null
  // Blur targets: blurA is shared scratch for the H pass; blurB holds the large
  // blur (clarity/dehaze), blurC the small blur (texture).
  private blurA: RenderTarget | null = null
  private blurB: RenderTarget | null = null
  private blurC: RenderTarget | null = null
  // Output of the noise-reduction pass, which feeds the pipeline in place of the
  // uploaded texture. Only one new target is needed: the separable pass borrows
  // `blurA` as its horizontal scratch, which is free at that point because the
  // clarity blurs do not run until later in the frame.
  private denoised: RenderTarget | null = null
  // Per-pixel local-contrast amount (currently just texture), built only when a
  // mask actually carries one. Positive contributions accumulate in .r and
  // negative ones in .g; the composite takes the difference.
  private amountMap: RenderTarget | null = null
  // Which parameters `denoised` currently holds the result for, or null when it
  // holds nothing usable. The denoise is the one pass whose output depends solely
  // on its own sliders, so this key is all it takes to skip it on every frame
  // driven by any other control. Cleared in `uploadImage` — a new image is the
  // one input to the pass that the key itself does not describe.
  private denoiseKey: string | null = null
  // How this image's luma noise is spread across brightness, from the estimate
  // taken at decode time. A property of the PIXELS, not of the sliders — which is
  // why it arrives through uploadImage and stays out of `denoiseKey`: it can only
  // change when the image does, and that already clears the key.
  private lumaShape: number[] = lumaShapeCurve(null)
  // The chroma pyramid, coarsest last. Each level owns the downsample of the
  // level above (`down`) plus two scratch targets: `a` takes the horizontal
  // denoise pass and is then recycled for the merge, `b` takes the vertical one.
  private pyramid: { down: RenderTarget; a: RenderTarget; b: RenderTarget }[] = []
  // How hard the denoise may work; see DenoiseQuality. Part of `denoiseKey`, so
  // promoting a frame to quality re-runs the pass and demoting it back reuses
  // nothing — which is correct, they are different pictures.
  private denoiseQuality: DenoiseQuality = 'preview'
  // Non-local means scratch, allocated on first use rather than with the image:
  // these are full-resolution and most sessions never ask for a quality pass at
  // all (thumbnails never do). `nlmDistance` holds one candidate's half-finished
  // patch distance; the two accumulators ping-pong the running totals.
  private nlmDistance: RenderTarget | null = null
  private nlmAccumA: RenderTarget | null = null
  private nlmAccumB: RenderTarget | null = null
  // The same three again per pyramid level, so the identical filter can run at
  // every scale. This is what reaches the slow mottle a full-resolution search
  // cannot see, however wide it is made.
  private nlmLevels: { distance: RenderTarget; accumA: RenderTarget; accumB: RenderTarget }[] = []
  // A quality pass in flight, spread over frames. `key` is the denoise key it is
  // computing, so a slider moved mid-flight abandons it rather than finishing a
  // picture nobody asked for any more; `index` is the next candidate to process.
  private nlmJob: { key: string; index: number; read: RenderTarget; write: RenderTarget } | null = null
  // False makes the quality pass finish inside a single render() — what the
  // export needs, since it renders once and reads the pixels straight back.
  private progressiveDenoise = true

  private imageWidth = 0
  private imageHeight = 0
  private hasImage = false

  /**
   * Builds the program, uploads the quad geometry and prepares an (empty)
   * image texture. The canvas must already have a live WebGL2 context.
   *
   * @param gl - The WebGL2 context from the host canvas.
   */
  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER)

    // A quad spanning clip space, drawn as a triangle strip.
    const vertices = new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1])
    const buffer = gl.createBuffer()
    const vao = gl.createVertexArray()
    if (buffer === null || vao === null) {
      throw new Error('Failed to create geometry buffers')
    }
    this.buffer = buffer
    this.vao = vao
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW)
    const aPos = gl.getAttribLocation(this.program, 'aPos')
    gl.enableVertexAttribArray(aPos)
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)
    gl.bindVertexArray(null)

    const texture = gl.createTexture()
    if (texture === null) {
      throw new Error('Failed to create texture')
    }
    this.texture = texture
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)

    // Tone-curve LUT texture. Single-channel (R8), 256 input entries × 4 channel
    // rows, LINEAR so lookups interpolate smoothly between entries. Seeded with an
    // identity ramp so the pipeline is a passthrough until the host uploads curves.
    const curveLut = gl.createTexture()
    if (curveLut === null) {
      throw new Error('Failed to create curve LUT texture')
    }
    this.curveLut = curveLut
    gl.bindTexture(gl.TEXTURE_2D, curveLut)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    const identityLut = new Uint8Array(256 * 4)
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 256; i++) {
        identityLut[row * 256 + i] = i
      }
    }
    // R8 rows are 256 bytes, but set UNPACK_ALIGNMENT to 1 to be format-agnostic,
    // and FLIP_Y to false so channel rows are not swapped (uploadImage sets it true).
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 4, 0, gl.RED, gl.UNSIGNED_BYTE, identityLut)

    this.uScale = gl.getUniformLocation(this.program, 'uScale')
    this.uFlipV = gl.getUniformLocation(this.program, 'uFlipV')
    this.uImage = gl.getUniformLocation(this.program, 'uImage')
    this.uCurveLut = gl.getUniformLocation(this.program, 'uCurveLut')
    this.uExposure = gl.getUniformLocation(this.program, 'uExposure')
    this.uContrast = gl.getUniformLocation(this.program, 'uContrast')
    this.uHighlights = gl.getUniformLocation(this.program, 'uHighlights')
    this.uShadows = gl.getUniformLocation(this.program, 'uShadows')
    this.uWhites = gl.getUniformLocation(this.program, 'uWhites')
    this.uBlacks = gl.getUniformLocation(this.program, 'uBlacks')
    this.uTemperature = gl.getUniformLocation(this.program, 'uTemperature')
    this.uTemplate = gl.getUniformLocation(this.program, 'uTemplate')
    this.uTint = gl.getUniformLocation(this.program, 'uTint')
    this.uVibrance = gl.getUniformLocation(this.program, 'uVibrance')
    this.uSaturation = gl.getUniformLocation(this.program, 'uSaturation')
    this.uGradeShadow = gl.getUniformLocation(this.program, 'uGradeShadow')
    this.uGradeMid = gl.getUniformLocation(this.program, 'uGradeMid')
    this.uGradeHigh = gl.getUniformLocation(this.program, 'uGradeHigh')
    this.uGradeBlending = gl.getUniformLocation(this.program, 'uGradeBlending')
    this.uGradeBalance = gl.getUniformLocation(this.program, 'uGradeBalance')
    this.uMixer = gl.getUniformLocation(this.program, 'uMixer')
    this.uTexel = gl.getUniformLocation(this.program, 'uTexel')
    this.uSharpness = gl.getUniformLocation(this.program, 'uSharpness')
    this.uThreshold = gl.getUniformLocation(this.program, 'uThreshold')

    this.clarityProgram = createProgram(gl, VERTEX_SHADER, CLARITY_FRAGMENT_SHADER)
    this.uClarityScale = gl.getUniformLocation(this.clarityProgram, 'uScale')
    this.uClarityFlipV = gl.getUniformLocation(this.clarityProgram, 'uFlipV')
    this.uClarityDeveloped = gl.getUniformLocation(this.clarityProgram, 'uDeveloped')
    this.uClarityBlur = gl.getUniformLocation(this.clarityProgram, 'uBlur')
    this.uClarityBlurSmall = gl.getUniformLocation(this.clarityProgram, 'uBlurSmall')
    this.uClarity = gl.getUniformLocation(this.clarityProgram, 'uClarity')
    this.uHighlightClipping = gl.getUniformLocation(this.clarityProgram, 'uHighlightClipping')
    this.uShadowClipping = gl.getUniformLocation(this.clarityProgram, 'uShadowClipping')
    this.uDehaze = gl.getUniformLocation(this.clarityProgram, 'uDehaze')
    this.uTexture = gl.getUniformLocation(this.clarityProgram, 'uTexture')
    this.uVignette = gl.getUniformLocation(this.clarityProgram, 'uVignette')
    this.uVignetteMid = gl.getUniformLocation(this.clarityProgram, 'uVignetteMid')
    this.uVignetteFeather = gl.getUniformLocation(this.clarityProgram, 'uVignetteFeather')
    this.uFrameAspect = gl.getUniformLocation(this.clarityProgram, 'uFrameAspect')
    this.uBackdrop = gl.getUniformLocation(this.clarityProgram, 'uBackdrop')
    this.uGrain = gl.getUniformLocation(this.clarityProgram, 'uGrain')
    this.uGrainSize = gl.getUniformLocation(this.clarityProgram, 'uGrainSize')
    this.uGrainRoughness = gl.getUniformLocation(this.clarityProgram, 'uGrainRoughness')
    this.uUvMatrix = gl.getUniformLocation(this.clarityProgram, 'uUvMatrix')
    this.uUvCenter = gl.getUniformLocation(this.clarityProgram, 'uUvCenter')
    this.uGeometry = gl.getUniformLocation(this.clarityProgram, 'uGeometry')
    this.uLensK1 = gl.getUniformLocation(this.clarityProgram, 'uLensK1')
    this.uLensScale = gl.getUniformLocation(this.clarityProgram, 'uLensScale')
    this.uClarityOffset = gl.getUniformLocation(this.clarityProgram, 'uOffset')
    this.uOverlayMask = gl.getUniformLocation(this.clarityProgram, 'uOverlayMask')
    this.uOverlay = gl.getUniformLocation(this.clarityProgram, 'uOverlay')
    this.uOverlayInvert = gl.getUniformLocation(this.clarityProgram, 'uOverlayInvert')
    this.uAmountMapTex = gl.getUniformLocation(this.clarityProgram, 'uAmountMap')
    this.uUseAmountMap = gl.getUniformLocation(this.clarityProgram, 'uUseAmountMap')
    this.uAmountRange = gl.getUniformLocation(this.clarityProgram, 'uAmountRange')

    this.blurProgram = createProgram(gl, VERTEX_SHADER, BLUR_FRAGMENT_SHADER)
    this.uBlurScale = gl.getUniformLocation(this.blurProgram, 'uScale')
    this.uBlurFlipV = gl.getUniformLocation(this.blurProgram, 'uFlipV')
    this.uBlurSource = gl.getUniformLocation(this.blurProgram, 'uSource')
    this.uBlurDirection = gl.getUniformLocation(this.blurProgram, 'uDirection')
    this.uBlurRadius = gl.getUniformLocation(this.blurProgram, 'uRadius')

    this.denoiseProgram = createProgram(gl, VERTEX_SHADER, DENOISE_FRAGMENT_SHADER)
    this.uDenoiseScale = gl.getUniformLocation(this.denoiseProgram, 'uScale')
    this.uDenoiseFlipV = gl.getUniformLocation(this.denoiseProgram, 'uFlipV')
    this.uDenoiseSource = gl.getUniformLocation(this.denoiseProgram, 'uSource')
    this.uDenoiseOriginal = gl.getUniformLocation(this.denoiseProgram, 'uOriginal')
    this.uDenoiseDirection = gl.getUniformLocation(this.denoiseProgram, 'uDirection')
    this.uDenoiseColorRadius = gl.getUniformLocation(this.denoiseProgram, 'uColorRadius')
    this.uDenoiseLumaRadius = gl.getUniformLocation(this.denoiseProgram, 'uLumaRadius')
    this.uDenoiseEdgeSigma = gl.getUniformLocation(this.denoiseProgram, 'uEdgeSigma')
    this.uDenoiseLumaSigmaRange = gl.getUniformLocation(this.denoiseProgram, 'uLumaSigmaRange')
    this.uDenoiseDetail = gl.getUniformLocation(this.denoiseProgram, 'uDetail')
    this.uDenoiseFinal = gl.getUniformLocation(this.denoiseProgram, 'uFinal')
    // Arrays are addressed by their first element's location; uniform1fv fills
    // the rest from there.
    this.uDenoiseLumaShape = gl.getUniformLocation(this.denoiseProgram, 'uLumaShape[0]')

    this.downsampleProgram = createProgram(gl, VERTEX_SHADER, DOWNSAMPLE_FRAGMENT_SHADER)
    this.uDownsampleScale = gl.getUniformLocation(this.downsampleProgram, 'uScale')
    this.uDownsampleFlipV = gl.getUniformLocation(this.downsampleProgram, 'uFlipV')
    this.uDownsampleSource = gl.getUniformLocation(this.downsampleProgram, 'uSource')
    this.uDownsampleTexel = gl.getUniformLocation(this.downsampleProgram, 'uSourceTexel')

    this.mergeProgram = createProgram(gl, VERTEX_SHADER, PYRAMID_MERGE_FRAGMENT_SHADER)
    this.uMergeScale = gl.getUniformLocation(this.mergeProgram, 'uScale')
    this.uMergeFlipV = gl.getUniformLocation(this.mergeProgram, 'uFlipV')
    this.uMergeFine = gl.getUniformLocation(this.mergeProgram, 'uFine')
    this.uMergeCoarseClean = gl.getUniformLocation(this.mergeProgram, 'uCoarseClean')
    this.uMergeCoarseNoisy = gl.getUniformLocation(this.mergeProgram, 'uCoarseNoisy')
    this.uMergeChannels = gl.getUniformLocation(this.mergeProgram, 'uChannels')

    this.nlmDistanceProgram = createProgram(gl, VERTEX_SHADER, NLM_DISTANCE_FRAGMENT_SHADER)
    this.uNlmDistScale = gl.getUniformLocation(this.nlmDistanceProgram, 'uScale')
    this.uNlmDistFlipV = gl.getUniformLocation(this.nlmDistanceProgram, 'uFlipV')
    this.uNlmDistSource = gl.getUniformLocation(this.nlmDistanceProgram, 'uSource')
    this.uNlmDistShift = gl.getUniformLocation(this.nlmDistanceProgram, 'uShift')
    this.uNlmDistTexel = gl.getUniformLocation(this.nlmDistanceProgram, 'uTexel')

    this.nlmAccumulateProgram = createProgram(gl, VERTEX_SHADER, NLM_ACCUMULATE_FRAGMENT_SHADER)
    this.uNlmAccScale = gl.getUniformLocation(this.nlmAccumulateProgram, 'uScale')
    this.uNlmAccFlipV = gl.getUniformLocation(this.nlmAccumulateProgram, 'uFlipV')
    this.uNlmAccDistance = gl.getUniformLocation(this.nlmAccumulateProgram, 'uDistance')
    this.uNlmAccSource = gl.getUniformLocation(this.nlmAccumulateProgram, 'uSource')
    this.uNlmAccAccum = gl.getUniformLocation(this.nlmAccumulateProgram, 'uAccum')
    this.uNlmAccShift = gl.getUniformLocation(this.nlmAccumulateProgram, 'uShift')
    this.uNlmAccTexel = gl.getUniformLocation(this.nlmAccumulateProgram, 'uTexel')
    this.uNlmAccSigma = gl.getUniformLocation(this.nlmAccumulateProgram, 'uSigma')
    this.uNlmAccH = gl.getUniformLocation(this.nlmAccumulateProgram, 'uH')
    this.uNlmAccLumaShape = gl.getUniformLocation(this.nlmAccumulateProgram, 'uLumaShape[0]')

    this.nlmResolveProgram = createProgram(gl, VERTEX_SHADER, NLM_RESOLVE_FRAGMENT_SHADER)
    this.uNlmResScale = gl.getUniformLocation(this.nlmResolveProgram, 'uScale')
    this.uNlmResFlipV = gl.getUniformLocation(this.nlmResolveProgram, 'uFlipV')
    this.uNlmResAccum = gl.getUniformLocation(this.nlmResolveProgram, 'uAccum')
    this.uNlmResChroma = gl.getUniformLocation(this.nlmResolveProgram, 'uChroma')
    this.uNlmResOriginal = gl.getUniformLocation(this.nlmResolveProgram, 'uOriginal')
    this.uNlmResDetail = gl.getUniformLocation(this.nlmResolveProgram, 'uDetail')

    this.maskProgram = createProgram(gl, VERTEX_SHADER, MASK_FRAGMENT_SHADER)
    this.uMaskScale = gl.getUniformLocation(this.maskProgram, 'uScale')
    this.uMaskOffset = gl.getUniformLocation(this.maskProgram, 'uOffset')
    this.uMaskFlipV = gl.getUniformLocation(this.maskProgram, 'uFlipV')
    this.uMaskImage = gl.getUniformLocation(this.maskProgram, 'uImage')
    this.uMaskTex = gl.getUniformLocation(this.maskProgram, 'uMask')
    this.uMaskInvert = gl.getUniformLocation(this.maskProgram, 'uInvert')
    // One uniform per mask-adjustment key: store key → shader uniform.
    this.maskAdjLoc = Object.fromEntries(
      MASK_TONE_KEYS.map((key) => [
        key,
        gl.getUniformLocation(this.maskProgram, `u${key[0].toUpperCase()}${key.slice(1)}`),
      ]),
    )

    this.amountProgram = createProgram(gl, VERTEX_SHADER, AMOUNT_MAP_FRAGMENT_SHADER)
    this.uAmountScale = gl.getUniformLocation(this.amountProgram, 'uScale')
    this.uAmountFlipV = gl.getUniformLocation(this.amountProgram, 'uFlipV')
    this.uAmountMaskTex = gl.getUniformLocation(this.amountProgram, 'uMask')
    this.uAmountValue = gl.getUniformLocation(this.amountProgram, 'uAmount')
    this.uAmountInvert = gl.getUniformLocation(this.amountProgram, 'uInvert')
    this.uAmountUseMask = gl.getUniformLocation(this.amountProgram, 'uUseMask')

    this.brushProgram = createProgram(gl, BRUSH_VERTEX_SHADER, BRUSH_FRAGMENT_SHADER)
    this.uBrushCenter = gl.getUniformLocation(this.brushProgram, 'uCenter')
    this.uBrushRadius = gl.getUniformLocation(this.brushProgram, 'uRadius')
    this.uBrushHardness = gl.getUniformLocation(this.brushProgram, 'uHardness')

    this.gradientProgram = createProgram(gl, GRADIENT_VERTEX_SHADER, GRADIENT_FRAGMENT_SHADER)
    this.uGradP1 = gl.getUniformLocation(this.gradientProgram, 'uP1')
    this.uGradP2 = gl.getUniformLocation(this.gradientProgram, 'uP2')
    this.uGradImageSize = gl.getUniformLocation(this.gradientProgram, 'uImageSize')

    this.radialProgram = createProgram(gl, GRADIENT_VERTEX_SHADER, RADIAL_FRAGMENT_SHADER)
    this.uRadCenter = gl.getUniformLocation(this.radialProgram, 'uCenter')
    this.uRadRadii = gl.getUniformLocation(this.radialProgram, 'uRadii')
    this.uRadRotation = gl.getUniformLocation(this.radialProgram, 'uRotation')
    this.uRadFeather = gl.getUniformLocation(this.radialProgram, 'uFeather')
    this.uRadImageSize = gl.getUniformLocation(this.radialProgram, 'uImageSize')

    gl.clearColor(0, 0, 0, 0)
  }

  clearImage(): void {
    const gl = this.gl
    this.hasImage = false
    this.imageWidth = 0
    this.imageHeight = 0
    this.denoiseKey = null
    this.developedKey = null
    this.finalDeveloped = null
    this.nlmJob = null
    this.lumaShape = lumaShapeCurve(null)
    this.disposePyramid()
    this.disposeNlm()
    this.disposeMaskTargets()
    for (const target of [this.developed, this.developed2, this.blurA, this.blurB, this.blurC, this.denoised, this.amountMap]) {
      if (target !== null) {
        deleteRenderTarget(gl, target)
      }
    }
    this.developed = null
    this.developed2 = null
    this.blurA = null
    this.blurB = null
    this.blurC = null
    this.denoised = null
    this.amountMap = null
  }

  /**
   * Uploads the decoded image to the GPU texture. Call this only when the image
   * itself changes, not on every adjustment.
   *
   * @param bitmap - The decoded frame to draw.
   * @param noise - The frame's measured noise, from `decodeImage`. Only its
   *   brightness curve is read here — the σs themselves drive the Auto button in
   *   the React layer, not the renderer. Omit it (or pass `null`) for a frame
   *   with no measurement, such as a preset thumbnail rendered from a downscaled
   *   copy, whose noise has already been averaged away by the downscale and would
   *   measure as a lie.
   */
  uploadImage(bitmap: ImageBitmap, noise?: NoiseEstimate | null): void {
    const gl = this.gl
    // Drop all image-sized scratch buffers before allocating the next frame.
    // In particular, a completed quality denoise can retain several full-size
    // NLM targets; keeping those alive while building the next pyramid can
    // exhaust GPU memory and leave the new image blank.
    this.clearImage()
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    // This is an ImageBitmap source: WebGL uses the bitmap's own origin and
    // ignores UNPACK_FLIP_Y_WEBGL for this upload. Mask byte arrays set that
    // global unpack flag explicitly in uploadMaskAlpha.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    this.imageWidth = bitmap.width
    this.imageHeight = bitmap.height
    this.hasImage = true

    // The off-screen targets live at image resolution.
    this.amountMap = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.denoised = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.lumaShape = lumaShapeCurve(noise)
    this.buildPyramid(bitmap.width, bitmap.height)
    // The cached denoise belongs to the previous image; the sliders may not have
    // moved, but the pixels underneath them have.
    this.denoiseKey = null
    this.developedKey = null
    this.finalDeveloped = null
    this.developed = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.developed2 = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.blurA = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.blurB = createRenderTarget(gl, bitmap.width, bitmap.height)
    this.blurC = createRenderTarget(gl, bitmap.width, bitmap.height)
    // Mask alpha targets are image-sized too; drop them so they rebuild fresh
    // against the new image (the store clears masks on load in any case).
    this.disposeMaskTargets()
  }

  /**
   * Uploads a generated alpha into a mask's target, replacing whatever it held.
   *
   * The target is reallocated at the alpha's own resolution, which need not be
   * the image's: the mask pass samples it with normalised UVs and LINEAR
   * filtering, so a smaller alpha is stretched by the GPU for free.
   *
   * Does **not** touch `entry.version` — {@link syncMasks} owns that bookkeeping.
   *
   * @param maskId - The mask to fill. Unknown ids are ignored (no target yet).
   * @param maskAlpha - The weight map, one byte per pixel.
   */
  uploadMaskAlpha(maskId: string, maskAlpha: MaskAlpha): void {
    const entry = this.maskTargets.get(maskId)
    if (entry === undefined) return
    const gl = this.gl
    const { width, height, data } = maskAlpha

    // The target is RGBA8 and the mask shader reads the weight from `.r`, so the
    // single channel is expanded into R and the rest left at zero.
    const rgba = new Uint8Array(width * height * 4)
    for (let index = 0; index < width * height; index++) {
      rgba[index * 4] = data[index]
    }

    gl.bindTexture(gl.TEXTURE_2D, entry.target.texture)
    // Byte-array masks honor UNPACK_FLIP_Y_WEBGL; ImageBitmap uploads do not.
    // Set the choice explicitly so the canvas origin matches the producer.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, maskAlpha.unpackFlipY ?? true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    entry.target.width = width
    entry.target.height = height
  }

  /**
   * Uploads the compiled tone-curve LUTs to the GPU. Call only when the curves
   * change, not on every adjustment. The buffer is the flat 256×4 R8 layout from
   * `compileCurveTexture` (row 0 = master rgb, rows 1–3 = red/green/blue).
   *
   * @param data - `256 * 4` bytes, row-major, each entry an output value 0..255.
   */
  uploadCurves(data: Uint8Array): void {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, this.curveLut)
    // Match the R8 upload state from the constructor: tight rows, no vertical flip
    // (uploadImage leaves FLIP_Y true, which would swap the channel rows).
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 4, 0, gl.RED, gl.UNSIGNED_BYTE, data)
  }

  /**
   * Packs the colour-mixer's flat per-channel keys into the shader's vec3 array,
   * one (hue, sat, lum) triple per wedge channel, in `colorMixerAdjustment` order
   * so the GPU cannot drift from the wheel the UI renders.
   */
  private mixerUniforms(adjustments: RenderAdjustments): Float32Array {
    return new Float32Array(
      colorMixerAdjustment.flatMap((option) => [
        adjustments[option.hueKey as keyof RenderAdjustments],
        adjustments[option.satKey as keyof RenderAdjustments],
        adjustments[option.lumKey as keyof RenderAdjustments],
      ]),
    )
  }

  /**
   * Sets the crop region for the next frame, or `null` for the full frame. The
   * crop is non-destructive: it only changes which part of the developed texture
   * the composite samples.
   *
   * @param region - The crop in image pixels, or `null` for the whole image.
   * @param imageWidth - Full image width in pixels, the region's frame of reference.
   * @param imageHeight - Full image height in pixels.
   */
  setCrop(region: CropRegion | null, imageWidth: number, imageHeight: number) : void {
    this.cropRegion = region
    this.cropImageSize = [imageWidth, imageHeight]
  }

  /**
   * Sets the 90° turns and mirroring applied to the image for the next frame.
   * Like the crop, it is a remap of the composite's sampling coordinates — no
   * pixels move and nothing is re-uploaded, so it is free to change per frame.
   *
   * Defaults to {@link IDENTITY_ORIENTATION}, so a caller that never touches
   * this renders exactly as before.
   *
   * @param orientation - The turns and flips to display.
   */
  setOrientation(orientation: Orientation): void {
    this.orientation = orientation
  }

  /**
   * Sets the lens distortion, keystone, scale and offset for the next frame.
   *
   * Like the crop and the orientation this only moves sampling coordinates, so
   * it costs nothing per frame and needs no re-upload. It deliberately does
   * *not* change the displayed frame: the picture shifts inside the same
   * rectangle, and the backdrop shows wherever it no longer reaches.
   *
   * Defaults to {@link IDENTITY_GEOMETRY}, so a caller that never touches this
   * renders exactly as before.
   *
   * @param geometry - The geometry slice to display.
   */
  setGeometry(geometry: Geometry): void {
    this.geometry = geometry
  }

  /**
   * Sets the colour painted behind the frame where the free-angle rotation
   * leaves the quad short of the letterbox corners.
   *
   * The letterbox is sized to the rotated bounding box, so with no free angle
   * nothing ever shows through and the uniform is inert. Defaults to black; the
   * host should match it to its panel background for a Lightroom-style mat.
   *
   * @param red - Red channel, 0..1.
   * @param green - Green channel, 0..1.
   * @param blue - Blue channel, 0..1.
   */
  setBackdrop(red: number, green: number, blue: number): void {
    this.backdrop = [red, green, blue]
  }

  /**
   * Sets the interactive view transform (zoom/pan) for the next frame. Applied
   * to the final composite on top of the letterbox: the fitted image is scaled
   * by `scale` around the canvas centre and translated by the clip-space offset.
   *
   * @param scale - Zoom multiplier over the fit-to-canvas size (1 = fitted).
   * @param offsetX - Horizontal pan in clip space (−1..1 spans the canvas width).
   * @param offsetY - Vertical pan in clip space (−1..1 spans the canvas height).
   */
  setView(scale: number, offsetX: number, offsetY: number): void {
    this.viewScale = scale;
    this.viewOffset = [offsetX, offsetY];
  }

  /** Display aid only. Export renderers keep their default of false. */
  setHighlightClipping(enabled: boolean): void {
    this.highlightClipping = enabled
  }

  /** Preview-only warning; disabled by default on export renderers. */
  setShadowClipping(enabled: boolean): void {
    this.shadowClipping = enabled
  }

  /**
   * Draws the current image with the given adjustments into the canvas at the
   * given backing-store size. Fits the image to the canvas, preserving aspect.
   *
   * @param adjustments - The defaulted per-frame adjustment values.
   * @param canvasWidth - Canvas backing-store width in device pixels.
   * @param canvasHeight - Canvas backing-store height in device pixels.
   */
  /**
   * Runs one 1D Gaussian pass: blurs `sourceTexture` along `(dirX, dirY)` into
   * `target`. Composed twice (H then V) it yields a separable 2D blur.
   *
   * @param sourceTexture - The texture to blur (a previous pass's FBO texture).
   * @param target - The render target to write the blurred result into.
   * @param dirX - Per-texel step on X (1/width for a horizontal pass, else 0).
   * @param dirY - Per-texel step on Y (1/height for a vertical pass, else 0).
   * @param radius - Blur radius in texels (≈ 3·sigma).
   */
  private blur1D(sourceTexture: WebGLTexture, target: RenderTarget, dirX: number, dirY: number, radius: number): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(this.blurProgram)
    gl.uniform2f(this.uBlurScale, 1, 1)
    gl.uniform1f(this.uBlurFlipV, 1) // samples an FBO texture
    gl.uniform2f(this.uBlurDirection, dirX, dirY)
    gl.uniform1f(this.uBlurRadius, radius)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, sourceTexture)
    gl.uniform1i(this.uBlurSource, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /**
   * Runs one 1D denoise pass: filters `sourceTexture` along `(dirX, dirY)` into
   * `target`. Composed twice (H then V) it approximates a separable 2D chroma
   * blur and luminance bilateral.
   *
   * A bilateral is not separable in the strict sense, so running it H-then-V is
   * an approximation. At these radii (≤ 6 texels) the artefact is invisible, and
   * it turns a cost of `(2r+1)²` taps into `2·(2r+1)`.
   *
   * Unlike {@link blur1D} this sets `uFlipV = 0` on both passes, which makes the
   * pair an exact identity mapping of texture coordinates (`target[t]` comes from
   * `source[t]`). That is deliberate, and it buys two things: `denoised` carries
   * the *same* orientation as the uploaded texture it replaces, so the pipeline
   * pass keeps `uFlipV = 0` whether or not the denoise ran; and `uOriginal` can be
   * sampled at the very same `vUv` as `uSource` on the final pass, with no
   * coordinate correction to get wrong.
   *
   * @param sourceTexture - The texture to filter.
   * @param target - The render target to write the filtered result into.
   * @param dirX - Per-texel step on X (1/width for a horizontal pass, else 0).
   * @param dirY - Per-texel step on Y (1/height for a vertical pass, else 0).
   * @param params - The frame's denoise parameters, from `denoiseParams`.
   * @param isFinal - True on the vertical pass, the one that applies `detail`.
   */
  private denoise1D(
    sourceTexture: WebGLTexture,
    target: RenderTarget,
    dirX: number,
    dirY: number,
    params: DenoiseParams,
    isFinal: boolean,
  ): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(this.denoiseProgram)
    gl.uniform2f(this.uDenoiseScale, 1, 1)
    gl.uniform1f(this.uDenoiseFlipV, 0) // identity mapping; see the note above
    gl.uniform2f(this.uDenoiseDirection, dirX, dirY)
    gl.uniform1f(this.uDenoiseColorRadius, params.colorRadius)
    gl.uniform1f(this.uDenoiseLumaRadius, params.lumaRadius)
    gl.uniform1f(this.uDenoiseEdgeSigma, CHROMA_EDGE_SIGMA)
    gl.uniform1f(this.uDenoiseLumaSigmaRange, params.lumaSigmaRange)
    gl.uniform1f(this.uDenoiseDetail, params.detail)
    gl.uniform1f(this.uDenoiseFinal, isFinal ? 1 : 0)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, sourceTexture)
    gl.uniform1i(this.uDenoiseSource, 0)
    // The untouched image, for the detail mix. Bound on both passes even though
    // only the final one reads it: leaving the sampler pointing at whatever unit
    // was last used is how a "why is it sampling itself" bug gets written.
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.texture)
    gl.uniform1i(this.uDenoiseOriginal, 1)
    gl.uniform1fv(this.uDenoiseLumaShape, this.lumaShape)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /**
   * Allocates the chroma pyramid for an image of this size, replacing whatever
   * the previous image left behind.
   *
   * Stops early once a level would fall below {@link MIN_PYRAMID_SIZE}, so the
   * number of levels is a property of the image rather than a constant — a
   * 4000px frame gets both, a 200px one gets neither, and the render path asks
   * how many it actually got rather than assuming.
   *
   * The targets are asked for half-float storage. This is the one place in the
   * pipeline that computes a *difference* of two rendered images, and 8 bits
   * quantise it hard enough to band a clear sky; the extension is optional and
   * `createRenderTarget` falls back on its own. The cost is negligible either
   * way: every level together is under a third of one full-resolution target.
   *
   * @param width - Full-resolution image width.
   * @param height - Full-resolution image height.
   */
  private buildPyramid(width: number, height: number): void {
    const gl = this.gl
    this.disposePyramid()
    for (let level = 1; level <= COLOR_PYRAMID_MAX_LEVELS; level++) {
      const levelWidth = pyramidSize(width, level)
      const levelHeight = pyramidSize(height, level)
      if (levelWidth < MIN_PYRAMID_SIZE || levelHeight < MIN_PYRAMID_SIZE) {
        break
      }
      this.pyramid.push({
        down: createRenderTarget(gl, levelWidth, levelHeight, { format: 'rgba16f' }),
        a: createRenderTarget(gl, levelWidth, levelHeight, { format: 'rgba16f' }),
        b: createRenderTarget(gl, levelWidth, levelHeight, { format: 'rgba16f' }),
      })
    }
  }

  /** Frees every chroma pyramid target and empties the list. */
  private disposePyramid(): void {
    const gl = this.gl
    for (const level of this.pyramid) {
      deleteRenderTarget(gl, level.down)
      deleteRenderTarget(gl, level.a)
      deleteRenderTarget(gl, level.b)
    }
    this.pyramid = []
  }

  /**
   * Shrinks `sourceTexture` to a quarter of its size on each axis, into `target`.
   *
   * @param sourceTexture - The texture to shrink.
   * @param sourceWidth - Its width, which sets the tap offsets.
   * @param sourceHeight - Its height.
   * @param target - The quarter-sized render target to fill.
   */
  private downsample(
    sourceTexture: WebGLTexture,
    sourceWidth: number,
    sourceHeight: number,
    target: RenderTarget,
  ): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(this.downsampleProgram)
    gl.uniform2f(this.uDownsampleScale, 1, 1)
    gl.uniform1f(this.uDownsampleFlipV, 0) // identity mapping, as in denoise1D
    gl.uniform2f(this.uDownsampleTexel, 1 / sourceWidth, 1 / sourceHeight)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, sourceTexture)
    gl.uniform1i(this.uDownsampleSource, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /**
   * Folds a cleaned coarse level back into a finer image, on the chosen channels.
   *
   * @param fine - The finer image; everything `channels` does not select, and
   *   everything finer than the coarse level, survives intact.
   * @param coarseClean - The level below, after its own denoise.
   * @param coarseNoisy - The same level before it, so the difference of the two
   *   is exactly what that denoise removed.
   * @param target - Where to write, at `fine`'s resolution.
   * @param channels - Which of (Y, Cb, Cr) the correction applies to.
   */
  private mergePyramid(
    fine: RenderTarget,
    coarseClean: RenderTarget,
    coarseNoisy: RenderTarget,
    target: RenderTarget,
    channels: readonly [number, number, number],
  ): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(this.mergeProgram)
    gl.uniform2f(this.uMergeScale, 1, 1)
    gl.uniform1f(this.uMergeFlipV, 0) // identity mapping, as in denoise1D
    gl.uniform3f(this.uMergeChannels, channels[0], channels[1], channels[2])
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, fine.texture)
    gl.uniform1i(this.uMergeFine, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, coarseClean.texture)
    gl.uniform1i(this.uMergeCoarseClean, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, coarseNoisy.texture)
    gl.uniform1i(this.uMergeCoarseNoisy, 2)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /**
   * Cleans the chroma the full-resolution pass cannot reach, and writes the
   * finished frame into `target`.
   *
   * Colour noise is not one problem but two at different scales. The speckle
   * between neighbouring pixels dies to a 16-texel blur; what survives it is
   * *mottle* — slow blotches tens of pixels wide, the kind that turns an
   * out-of-focus background into a colour rash. No practical radius at full
   * resolution reaches those, so the image is shrunk until they become speckle
   * again, cleaned there for almost nothing, and the correction lifted back.
   *
   * Runs coarsest-first so each level is denoised, corrected by the one below
   * it, and only then used to correct the one above — the corrections compose
   * instead of competing.
   *
   * @param fine - The full-resolution result of the ordinary denoise passes.
   * @param target - Where the finished frame goes; must be `fine`'s size and a
   *   different target.
   * @param levels - How many pyramid levels to use, already capped to the number
   *   allocated.
   * @param params - The frame's denoise parameters, for the edge guard.
   */
  private refineChroma(fine: RenderTarget, target: RenderTarget, levels: number, params: DenoiseParams): void {
    // Chroma only: luma has had its bilateral at full resolution, where its
    // detail lives, and re-filtering it here — at a quarter of the size, where
    // one texel is 16 pixels of the photo — is how a face turns to wax.
    const coarse: DenoiseParams = {
      ...params,
      colorRadius: COLOR_PYRAMID_RADIUS,
      lumaRadius: 0,
      detail: 0,
      maxRadius: COLOR_PYRAMID_RADIUS,
    }

    let source = fine
    for (let level = 0; level < levels; level++) {
      this.downsample(source.texture, source.width, source.height, this.pyramid[level].down)
      source = this.pyramid[level].down
    }

    // `clean` is the finished, corrected level below the one being handled.
    let clean: RenderTarget | null = null
    for (let level = levels - 1; level >= 0; level--) {
      const { down, a, b } = this.pyramid[level]
      this.denoise1D(down.texture, a, 1 / down.width, 0, coarse, false)
      this.denoise1D(a.texture, b, 0, 1 / down.height, coarse, false)
      if (clean === null) {
        clean = b
      } else {
        // `a` held the horizontal scratch, which is spent — so the merge lands
        // there rather than in a fourth target per level.
        this.mergePyramid(b, clean, this.pyramid[level + 1].down, a, CHROMA_CHANNELS)
        clean = a
      }
    }

    if (clean !== null) {
      this.mergePyramid(fine, clean, this.pyramid[0].down, target, CHROMA_CHANNELS)
    }
  }

  /**
   * Chooses how hard the denoise may work from here on; see {@link DenoiseQuality}.
   *
   * Takes effect on the next {@link render}, and only re-runs the filter if the
   * level actually changed — the level is part of the pass's cache key, so
   * setting the same value twice costs nothing.
   *
   * @param quality - `preview` for the interactive filter, `quality` for
   *   non-local means. A `quality` request silently stays on `preview` when the
   *   context cannot render to half-float targets, since the accumulator needs a
   *   range 8 bits cannot hold.
   * @param progressive - Whether the quality pass may spread itself over several
   *   {@link render} calls, refining what is on screen as it goes. True for an
   *   interactive canvas; **false for anything that renders once and then reads
   *   the pixels**, such as the export, which would otherwise capture a frame
   *   holding only the first slice of the work.
   */
  setDenoiseQuality(quality: DenoiseQuality, progressive = true): void {
    this.denoiseQuality = quality
    this.progressiveDenoise = progressive
  }

  /**
   * Whether a quality pass is part-way through and needs more {@link render}
   * calls to finish.
   *
   * The host is expected to keep scheduling frames while this is true. Nothing
   * is wrong in the meantime — the canvas is showing the interactive filter's
   * result, which is a perfectly good picture; it is simply not the best one yet.
   *
   * @returns True while there is queued denoise work left.
   */
  isDenoisePending(): boolean {
    return this.nlmJob !== null
  }

  /**
   * Allocates the non-local means scratch, if it is not already there and the
   * context can hold it.
   *
   * @returns True when the quality pass has somewhere to work.
   */
  private ensureNlmTargets(): boolean {
    // The accumulator sums dozens of weights and dozens of weighted luminances,
    // which leaves the 0..1 range an 8-bit target would clamp to. Without the
    // float attachment there is no correct fallback, only a wrong picture — so
    // the pass declines to run and the caller keeps the bilateral.
    if (!supportsHalfFloatTargets(this.gl)) {
      return false
    }
    if (this.nlmDistance !== null && this.nlmDistance.width === this.imageWidth) {
      return true
    }
    this.disposeNlm()
    const gl = this.gl
    const { imageWidth: width, imageHeight: height } = this
    // One channel for the distance, two for the totals: at full resolution the
    // difference between this and three RGBA16F buffers is hundreds of megabytes
    // on a big frame.
    this.nlmDistance = createRenderTarget(gl, width, height, { format: 'r16f' })
    this.nlmAccumA = createRenderTarget(gl, width, height, { format: 'rg16f' })
    this.nlmAccumB = createRenderTarget(gl, width, height, { format: 'rg16f' })
    // The same three per pyramid level, for the luminance pyramid. They cost
    // essentially nothing — a sixteenth and a two-hundred-and-fifty-sixth of the
    // above — and they are what lets one filter run at every scale.
    this.nlmLevels = this.pyramid.map((level) => ({
      distance: createRenderTarget(gl, level.down.width, level.down.height, { format: 'r16f' }),
      accumA: createRenderTarget(gl, level.down.width, level.down.height, { format: 'rg16f' }),
      accumB: createRenderTarget(gl, level.down.width, level.down.height, { format: 'rg16f' }),
    }))
    return true
  }

  /** Frees the non-local means scratch, at every scale. */
  private disposeNlm(): void {
    const gl = this.gl
    for (const level of this.nlmLevels) {
      deleteRenderTarget(gl, level.distance)
      deleteRenderTarget(gl, level.accumA)
      deleteRenderTarget(gl, level.accumB)
    }
    this.nlmLevels = []
    for (const target of [this.nlmDistance, this.nlmAccumA, this.nlmAccumB]) {
      if (target !== null) {
        deleteRenderTarget(gl, target)
      }
    }
    this.nlmDistance = null
    this.nlmAccumA = null
    this.nlmAccumB = null
  }

  /**
   * Accumulates every candidate's weighted vote for one image, at whatever
   * resolution that image happens to be.
   *
   * One candidate at a time: measure how alike its neighbourhood is, weigh it by
   * that, add it to the running totals. Resolution-agnostic on purpose — the
   * pyramid runs this exact filter on a quarter-sized copy, which is the only way
   * to reach noise slower than the search window.
   *
   * @param source - The image to filter.
   * @param scratch - Distance buffer and the two ping-ponged accumulators, all
   *   at `source`'s resolution.
   * @param sigma - The noise σ to assume at this scale.
   * @param h - Filter strength, as a multiple of σ.
   * @returns Whichever accumulator ended up holding the totals.
   */
  private accumulateNlm(
    source: RenderTarget | { texture: WebGLTexture; width: number; height: number },
    scratch: { distance: RenderTarget; accumA: RenderTarget; accumB: RenderTarget },
    sigma: number,
    h: number,
  ): RenderTarget {
    const state = { index: 0, read: scratch.accumA, write: scratch.accumB }
    this.clearAccumulator(state.read)
    this.accumulateChunk(source, scratch, sigma, h, state, NLM_OFFSETS.length)
    return state.read
  }

  /** Empties an accumulator so a fresh run starts from zero totals. */
  private clearAccumulator(accumulator: RenderTarget): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, accumulator.framebuffer)
    gl.viewport(0, 0, accumulator.width, accumulator.height)
    gl.clear(gl.COLOR_BUFFER_BIT)
  }

  /**
   * Runs up to `count` candidates of an accumulation, resuming from `state`.
   *
   * The unit of interruption is one candidate, because that is the smallest step
   * that leaves the totals meaningful: its two passes must both have run, or the
   * distance buffer holds one candidate's data while the accumulator has already
   * counted it.
   *
   * @param source - The image being filtered.
   * @param scratch - Distance buffer and the two accumulators, at `source`'s size.
   * @param sigma - The noise σ to assume at this scale.
   * @param h - Filter strength, as a multiple of σ.
   * @param state - Where to resume from; advanced in place.
   * @param count - How many candidates to process before returning.
   */
  private accumulateChunk(
    source: RenderTarget | { texture: WebGLTexture; width: number; height: number },
    scratch: { distance: RenderTarget; accumA: RenderTarget; accumB: RenderTarget },
    sigma: number,
    h: number,
    state: { index: number; read: RenderTarget; write: RenderTarget },
    count: number,
  ): void {
    const gl = this.gl
    const { distance } = scratch
    const stepX = 1 / source.width
    const stepY = 1 / source.height
    const last = Math.min(state.index + count, NLM_OFFSETS.length)

    for (; state.index < last; state.index++) {
      const { dx, dy } = NLM_OFFSETS[state.index]
      const offsetX = dx * stepX
      const offsetY = dy * stepY
      const read = state.read
      const write = state.write

      gl.bindFramebuffer(gl.FRAMEBUFFER, distance.framebuffer)
      gl.viewport(0, 0, distance.width, distance.height)
      gl.useProgram(this.nlmDistanceProgram)
      gl.uniform2f(this.uNlmDistScale, 1, 1)
      gl.uniform1f(this.uNlmDistFlipV, 0) // identity mapping, as in denoise1D
      gl.uniform2f(this.uNlmDistShift, offsetX, offsetY)
      gl.uniform2f(this.uNlmDistTexel, stepX, stepY)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, source.texture)
      gl.uniform1i(this.uNlmDistSource, 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      gl.bindFramebuffer(gl.FRAMEBUFFER, write.framebuffer)
      gl.viewport(0, 0, write.width, write.height)
      gl.useProgram(this.nlmAccumulateProgram)
      gl.uniform2f(this.uNlmAccScale, 1, 1)
      gl.uniform1f(this.uNlmAccFlipV, 0)
      gl.uniform2f(this.uNlmAccShift, offsetX, offsetY)
      gl.uniform2f(this.uNlmAccTexel, stepX, stepY)
      gl.uniform1f(this.uNlmAccSigma, sigma)
      gl.uniform1f(this.uNlmAccH, h)
      gl.uniform1fv(this.uNlmAccLumaShape, this.lumaShape)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, distance.texture)
      gl.uniform1i(this.uNlmAccDistance, 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, source.texture)
      gl.uniform1i(this.uNlmAccSource, 1)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, read.texture)
      gl.uniform1i(this.uNlmAccAccum, 2)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

      state.read = write
      state.write = read
    }
  }

  /**
   * Divides the accumulated totals and rebuilds a picture from them.
   *
   * @param accum - The totals, from {@link accumulateNlm}.
   * @param chromaTexture - Where the colour comes from; its luminance is ignored.
   * @param originalTexture - The unfiltered luminance, for the detail mix.
   * @param detail - How much of that original luminance to mix back, 0..1.
   * @param target - Where the finished image goes.
   */
  private resolveNlm(
    accum: RenderTarget,
    chromaTexture: WebGLTexture,
    originalTexture: WebGLTexture,
    detail: number,
    target: RenderTarget,
  ): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.useProgram(this.nlmResolveProgram)
    gl.uniform2f(this.uNlmResScale, 1, 1)
    gl.uniform1f(this.uNlmResFlipV, 0)
    gl.uniform1f(this.uNlmResDetail, detail)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, accum.texture)
    gl.uniform1i(this.uNlmResAccum, 0)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, chromaTexture)
    gl.uniform1i(this.uNlmResChroma, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, originalTexture)
    gl.uniform1i(this.uNlmResOriginal, 2)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /**
   * Runs the interactive filter — the separable bilateral plus the colour
   * pyramid — into `target`.
   *
   * Also what the canvas shows while a quality pass is still being computed: a
   * perfectly good picture, just not the best one available yet.
   *
   * @param noise - The frame's denoise parameters.
   * @param levels - Colour pyramid levels to use.
   * @param scratchH - Scratch for the horizontal pass.
   * @param scratchV - Scratch for the vertical pass, used only with a pyramid.
   * @param target - Where the finished frame goes.
   */
  private runPreviewDenoise(
    noise: DenoiseParams,
    levels: number,
    scratchH: RenderTarget,
    scratchV: RenderTarget,
    target: RenderTarget,
  ): void {
    // With the pyramid on, the separable pair lands in the scratch and `target`
    // receives the merged result instead.
    const fine = levels > 0 ? scratchV : target
    this.denoise1D(this.texture, scratchH, 1 / this.imageWidth, 0, noise, false)
    this.denoise1D(scratchH.texture, fine, 0, 1 / this.imageHeight, noise, true)
    if (levels > 0) {
      this.refineChroma(fine, target, levels, noise)
    }
  }

  /** Begins a quality pass for `key`, with empty totals and nothing done yet. */
  private startNlmJob(key: string): void {
    if (this.nlmAccumA === null || this.nlmAccumB === null) {
      return
    }
    this.clearAccumulator(this.nlmAccumA)
    this.nlmJob = { key, index: 0, read: this.nlmAccumA, write: this.nlmAccumB }
  }

  /**
   * Advances the quality pass by one frame's worth of work, finishing it if that
   * was the last of the candidates.
   *
   * Progress is measured in candidates rather than time, and the slice is sized
   * from the image (see `nlmChunkSize`) so a 45 MP frame takes more frames
   * instead of longer ones. Nothing is written to `target` until the very end:
   * a half-accumulated total is not a dim picture, it is a wrong one, so the
   * interactive result stays on screen until there is something better to
   * replace it with.
   *
   * @param noise - The frame's denoise parameters.
   * @param levels - Colour pyramid levels to use.
   * @param scratchH - Scratch for the chroma horizontal pass, and for the
   *   resolve output when the luminance pyramid runs.
   * @param scratchChroma - Where the finished chroma lands.
   * @param scratchV - Scratch for the chroma vertical pass, used with a pyramid.
   * @param target - Where the finished frame goes, once there is one.
   * @returns True when the pass is complete and `target` now holds it.
   */
  private advanceNlmJob(
    noise: DenoiseParams,
    levels: number,
    scratchH: RenderTarget,
    scratchChroma: RenderTarget,
    scratchV: RenderTarget,
    target: RenderTarget,
  ): boolean {
    const job = this.nlmJob
    if (job === null || this.nlmDistance === null || this.nlmAccumA === null || this.nlmAccumB === null) {
      return false
    }
    const nlm = nlmParams(noise)
    const scratch = { distance: this.nlmDistance, accumA: this.nlmAccumA, accumB: this.nlmAccumB }
    const source = { texture: this.texture, width: this.imageWidth, height: this.imageHeight }
    const chunk = this.progressiveDenoise
      ? nlmChunkSize(this.imageWidth, this.imageHeight)
      : NLM_OFFSETS.length
    this.accumulateChunk(source, scratch, nlm.sigma, nlm.h, job, chunk)
    if (job.index < NLM_OFFSETS.length) {
      return false
    }

    // Last candidate done: build the colour half and put the two together. The
    // chroma passes are re-run here rather than kept from the frame the job
    // started on, because the buffers they would have to live in are the same
    // ones the clarity blurs rebuild every frame.
    const chroma: DenoiseParams = { ...noise, lumaRadius: 0, detail: 0, maxRadius: noise.colorRadius }
    let chromaTexture = this.texture
    if (noise.colorRadius > 0) {
      const fine = levels > 0 ? scratchV : scratchChroma
      this.denoise1D(this.texture, scratchH, 1 / this.imageWidth, 0, chroma, false)
      this.denoise1D(scratchH.texture, fine, 0, 1 / this.imageHeight, chroma, false)
      if (levels > 0) {
        this.refineChroma(fine, scratchChroma, levels, chroma)
      }
      chromaTexture = scratchChroma.texture
    }
    // The luminance pyramid reuses the colour one's targets, which are spent by
    // now: its result is in `scratchChroma` and about to be consumed.
    const lumaLevels = Math.min(NLM_PYRAMID_LEVELS, this.nlmLevels.length)
    this.resolveNlm(job.read, chromaTexture, this.texture, nlm.detail, lumaLevels > 0 ? scratchH : target)
    if (lumaLevels > 0) {
      this.refineLuma(scratchH, target, lumaLevels, noise)
    }
    this.nlmJob = null
    return true
  }

  /**
   * Cleans the luminance noise the full-resolution pass is blind to.
   *
   * A search of radius R averages over R pixels, so noise slower than that is
   * not weakly attenuated by it — it is invisible to it. On a smooth
   * out-of-focus background that leftover reads as faint mottling, and it is
   * *half* of everything the full-resolution pass leaves behind. Widening the
   * search cannot fix it: doubling the radius doubles the reach and quadruples
   * the cost, while the mottle is tens of pixels wide.
   *
   * Shrinking the picture fixes it. At a quarter size a 30-pixel blotch is 7
   * pixels across — exactly what this filter is good at — so each level runs the
   * same non-local means it always does, and only the *correction* comes back up.
   *
   * Coarsest-first, so each level is cleaned, corrected by the one below it, and
   * only then used to correct the one above.
   *
   * @param fine - The full-resolution result of {@link runNlm}.
   * @param target - Where the finished frame goes; must be `fine`'s size and a
   *   different target.
   * @param levels - How many pyramid levels to use, already capped to the number
   *   allocated.
   * @param params - The frame's denoise parameters.
   */
  private refineLuma(fine: RenderTarget, target: RenderTarget, levels: number, params: DenoiseParams): void {
    const nlm = nlmParams(params)

    let source: RenderTarget = fine
    for (let level = 0; level < levels; level++) {
      this.downsample(source.texture, source.width, source.height, this.pyramid[level].down)
      source = this.pyramid[level].down
    }

    // `clean` is the finished, corrected level below the one being handled.
    let clean: RenderTarget | null = null
    for (let level = levels - 1; level >= 0; level--) {
      const { down, a, b } = this.pyramid[level]
      const totals = this.accumulateNlm(down, this.nlmLevels[level], nlmLevelSigma(nlm.sigma, level + 1), nlm.h)
      // Colour comes straight from this level untouched: the colour pyramid has
      // already had its turn, and a second correction would double it. Detail is
      // 0 for the same reason — the mix back toward the original happens once,
      // at full resolution, where the user can see what they are trading.
      this.resolveNlm(totals, down.texture, down.texture, 0, b)
      if (clean === null) {
        clean = b
      } else {
        // `a` held the chroma pyramid's scratch, which is spent by now.
        this.mergePyramid(b, clean, this.pyramid[level + 1].down, a, LUMA_CHANNELS)
        clean = a
      }
    }

    if (clean !== null) {
      this.mergePyramid(fine, clean, this.pyramid[0].down, target, LUMA_CHANNELS)
    }
  }

  /**
   * Builds the per-pixel texture-amount map: the global slider, plus each mask's
   * own texture weighted by that mask's alpha.
   *
   * One trivial draw per contribution, accumulated with additive blending, and
   * no neighbourhood sampling anywhere — that is what keeps a local Texture from
   * costing two extra full-resolution blur passes per mask.
   *
   * Signs are split across two channels because the target is RGBA8 and a
   * normalised target cannot hold a negative: positives land in `.r`, negatives
   * in `.g`, and the composite subtracts. The framebuffer's own saturation at 1.0
   * is then exactly the ±`AMOUNT_MAP_RANGE` clamp, for free.
   *
   * @param masks - The mask stack, in draw order.
   * @param globalTexture - The global Texture slider, which is the map's base.
   * @param target - The map to fill.
   */
  private buildAmountMap(masks: Mask[], globalTexture: number, target: RenderTarget): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    // Start from nothing: every contribution below is added onto this. Set
    // explicitly rather than trusting the context-wide clear colour, since this
    // pass is the one place where a non-zero one would silently bias the result.
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)

    gl.useProgram(this.amountProgram)
    gl.bindVertexArray(this.vao)
    gl.uniform2f(this.uAmountScale, 1, 1)
    // Alphas are stored in the same orientation as `developed`, and this map is
    // read by the composite alongside it, so no flip on either side.
    gl.uniform1f(this.uAmountFlipV, 0)
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.FUNC_ADD)
    gl.blendFunc(gl.ONE, gl.ONE)

    // The global slider first, at full weight everywhere.
    gl.uniform1f(this.uAmountUseMask, 0)
    gl.uniform1f(this.uAmountValue, globalTexture)
    gl.uniform1f(this.uAmountInvert, 0)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    // Then one draw per mask that actually carries a texture delta.
    gl.uniform1f(this.uAmountUseMask, 1)
    gl.activeTexture(gl.TEXTURE0)
    for (const mask of masks) {
      const amount = mask.adjustments.texture ?? 0
      if (amount === 0) continue
      const entry = this.maskTargets.get(mask.id)
      if (entry === undefined) continue
      gl.uniform1f(this.uAmountValue, amount)
      gl.uniform1f(this.uAmountInvert, mask.invert ? 1 : 0)
      gl.bindTexture(gl.TEXTURE_2D, entry.target.texture)
      gl.uniform1i(this.uAmountMaskTex, 0)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    gl.disable(gl.BLEND)
  }

  /** Frees every per-mask alpha target and empties the map. */
  private disposeMaskTargets(): void {
    for (const entry of this.maskTargets.values()) {
      deleteRenderTarget(this.gl, entry.target)
    }
    this.maskTargets.clear()
  }

  /**
   * Sets the GPU blend state for a brush stamp. `add` unions coverage into the
   * mask (`dst = max(src, dst)`); `erase` carves it out (`dst *= 1 - srcA`).
   */
  private setBrushBlend(mode: BrushMode): void {
    const gl = this.gl
    gl.enable(gl.BLEND)
    if (mode === 'erase') {
      gl.blendEquation(gl.FUNC_ADD)
      gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA)
    } else {
      gl.blendEquation(gl.MAX)
      gl.blendFunc(gl.ONE, gl.ONE)
    }
  }

  /**
   * Stamps soft discs along a polyline into the currently-bound mask target.
   * Points are in image pixels; discs are spaced ≈ a quarter radius so a fast
   * drag still lays a continuous line. Assumes the target framebuffer/viewport
   * are already bound.
   */
  private stampDiscsAlong(points: MaskPoint[], radius: number, hardness: number, mode: BrushMode): void {
    const gl = this.gl
    if (points.length === 0) return
    gl.useProgram(this.brushProgram)
    gl.bindVertexArray(this.vao)
    gl.uniform1f(this.uBrushHardness, hardness)
    gl.uniform2f(this.uBrushRadius, (radius / this.imageWidth) * 2, (radius / this.imageHeight) * 2)
    this.setBrushBlend(mode)

    const stampAt = (px: number, py: number): void => {
      // Image px → clip. Y matches `developed`'s stored orientation (v=0 = image
      // top), so a painted point lands at the same place the composite shows it.
      gl.uniform2f(this.uBrushCenter, (px / this.imageWidth) * 2 - 1, (py / this.imageHeight) * 2 - 1)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    const spacing = Math.max(1, radius * 0.25)
    if (points.length === 1) {
      stampAt(points[0].x, points[0].y)
    }
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1]
      const b = points[i]
      const dx = b.x - a.x
      const dy = b.y - a.y
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / spacing))
      for (let s = 0; s <= steps; s++) {
        const t = s / steps
        stampAt(a.x + dx * t, a.y + dy * t)
      }
    }

    gl.disable(gl.BLEND)
    gl.blendEquation(gl.FUNC_ADD) // restore the default for any later blended pass
    gl.bindVertexArray(null)
  }

  /** Clears a mask target and re-stamps every stroke from scratch. */
  private rebuildMaskTarget(target: RenderTarget, strokes: BrushStroke[]): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    for (const stroke of strokes) {
      this.stampDiscsAlong(stroke.points, stroke.radius, stroke.hardness, stroke.mode)
    }
  }

  /** Applies refinement strokes over an uploaded AI alpha without clearing it. */
  private applyMaskRefinements(target: RenderTarget, strokes: BrushStroke[]): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    for (const stroke of strokes) {
      this.stampDiscsAlong(stroke.points, stroke.radius, stroke.hardness, stroke.mode)
    }
  }

  /**
   * Clears a mask target and rasterises a linear gradient into it. A `null`
   * gradient (a freshly created mask, before the first drag) leaves the target
   * empty — the correct render of "no gradient yet".
   *
   * @param target - The mask alpha target to overwrite.
   * @param gradient - The ramp, in image pixels, or `null` for an empty mask.
   */
  private rebuildGradientTarget(target: RenderTarget, gradient: GradientLine | null): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (gradient === null) return

    // The ramp overwrites the whole target, so blending must be off — otherwise
    // it would composite against the cleared contents. Set it explicitly rather
    // than trusting whatever the previous pass left.
    gl.disable(gl.BLEND)
    gl.useProgram(this.gradientProgram)
    gl.bindVertexArray(this.vao)
    gl.uniform2f(this.uGradP1, gradient.x1, gradient.y1)
    gl.uniform2f(this.uGradP2, gradient.x2, gradient.y2)
    gl.uniform2f(this.uGradImageSize, this.imageWidth, this.imageHeight)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  /**
   * Clears a mask target and rasterises a radial (elliptical) gradient into it.
   * A `null` shape (a freshly created mask, before the first drag) leaves the
   * target empty — the correct render of "no shape yet".
   *
   * @param target - The mask alpha target to overwrite.
   * @param radial - The ellipse, in image pixels, or `null` for an empty mask.
   */
  private rebuildRadialTarget(target: RenderTarget, radial: RadialShape | null): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    gl.viewport(0, 0, target.width, target.height)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (radial === null) return

    // The ellipse overwrites the whole target, so blending must be off — same as
    // the linear ramp: otherwise it would composite against the cleared contents.
    gl.disable(gl.BLEND)
    gl.useProgram(this.radialProgram)
    gl.bindVertexArray(this.vao)
    gl.uniform2f(this.uRadCenter, radial.cx, radial.cy)
    gl.uniform2f(this.uRadRadii, radial.rx, radial.ry)
    gl.uniform1f(this.uRadRotation, radial.rotation)
    gl.uniform1f(this.uRadFeather, radial.feather)
    gl.uniform2f(this.uRadImageSize, this.imageWidth, this.imageHeight)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  /**
   * Reconciles the per-mask alpha targets with the store's masks: creates a
   * target for each new mask, re-rasterises brush masks whose `version` changed,
   * and frees targets for removed masks. Call once per frame before the mask
   * passes. An AI mask whose alpha has not arrived yet keeps an empty target —
   * and a stale version, so it is retried on the next frame.
   *
   * @param masks - The store's current masks.
   * @param maskAlphas - Generated alphas for AI masks, keyed by mask id. An
   * entry appears only once its segmentation resolves, and is only fresh while
   * its `version` matches the mask's.
   */
  syncMasks(masks: Mask[], maskAlphas: MaskAlphaCache): void {
    const gl = this.gl
    if (!this.hasImage) return
    const live = new Set(masks.map((mask) => mask.id))
    for (const [id, entry] of this.maskTargets) {
      if (!live.has(id)) {
        deleteRenderTarget(gl, entry.target)
        this.maskTargets.delete(id)
      }
    }
    for (const mask of masks) {
      let entry = this.maskTargets.get(mask.id)

      if (entry === undefined) {
        entry = { target: createRenderTarget(gl, this.imageWidth, this.imageHeight), version: -1, refinementKey: '' }
        this.maskTargets.set(mask.id, entry)
      }
      // Rebuild when the source alpha or its refinements changed. Live painting
      // stamps straight into the target; the committed stroke then changes the
      // refinement key so this branch restores the base alpha and replays it.
      // An AI mask still waiting for alpha remains stale and retries next frame.
      if (entry.version !== mask.version || entry.refinementKey !== (mask.refinementKey ?? '')) {
        switch (mask.type) {
          case 'brush':
            this.rebuildMaskTarget(entry.target, mask.strokes)
            entry.version = mask.version
            entry.refinementKey = mask.refinementKey ?? ''
            break
          case 'linear':
            // Rasterised synchronously from 4 numbers: nothing to wait for, so
            // mark the version done unconditionally. A `null` gradient renders as
            // an empty target — the right result. (Leaving the version stale here,
            // as the AI branch does, would retry every frame forever.)
            this.rebuildGradientTarget(entry.target, mask.gradient)
            entry.version = mask.version
            entry.refinementKey = mask.refinementKey ?? ''
            break
          case 'radial':
            // Same story as `linear`: rasterised synchronously from 5 numbers,
            // nothing to wait for, so mark the version done unconditionally. A
            // `null` shape renders as an empty target — the right result.
            this.rebuildRadialTarget(entry.target, mask.radial)
            entry.version = mask.version
            entry.refinementKey = mask.refinementKey ?? ''
            break
          default: {
            // subject/background/sky/object: the alpha arrives asynchronously from
            // the segmentation worker. Until it does, leave the target empty and
            // the version stale so the next frame tries again.
            const alpha = maskAlphas.get(mask.id)
            const refinementKey = mask.refinementKey ?? ''
            if (
              alpha !== undefined &&
              alpha.version === mask.version &&
              (entry.version !== mask.version || entry.refinementKey !== refinementKey)
            ) {
              this.uploadMaskAlpha(mask.id, alpha)
              this.applyMaskRefinements(entry.target, mask.strokes)
              entry.version = mask.version
              entry.refinementKey = refinementKey
            }
          }
        }
      }
    }
  }

  /**
   * Live-paints one brush segment straight into a mask's alpha target, without
   * touching the store. Used during a drag for immediate feedback; the stroke is
   * committed (and the target authoritatively rebuilt) on pointer-up.
   *
   * @param maskId - The mask being painted.
   * @param from - Segment start in image pixels.
   * @param to - Segment end in image pixels.
   * @param radius - Brush radius in image pixels.
   * @param hardness - Edge softness, 0..1.
   * @param mode - Paint (`add`) or erase.
   */
  paintSegment(
    maskId: string,
    from: MaskPoint,
    to: MaskPoint,
    radius: number,
    hardness: number,
    mode: BrushMode,
  ): void {
    const entry = this.maskTargets.get(maskId)
    if (entry === undefined) return
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, entry.target.framebuffer)
    gl.viewport(0, 0, entry.target.width, entry.target.height)
    this.stampDiscsAlong([from, to], radius, hardness, mode)
  }

  render(adjustments: RenderAdjustments, masks: Mask[], maskAlphas: MaskAlphaCache, overlayMaskId: string | null, canvasWidth: number, canvasHeight: number, viewOnly = false, maskOnly = false): void {
    const gl = this.gl
    if (!this.hasImage || this.developed === null || this.developed2 === null || this.blurA === null || this.blurB === null || this.blurC === null || this.denoised === null || this.amountMap === null || canvasWidth === 0 || canvasHeight === 0) {
      // Nothing to draw: just clear the canvas.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, canvasWidth, canvasHeight)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return
    }
    const developed = this.developed
    const blurA = this.blurA
    const blurB = this.blurB
    const blurC = this.blurC
    const denoised = this.denoised
    const amountMap = this.amountMap

    // A mask carrying its own Texture needs the same small blur the global
    // slider does, so it has to count towards the skip below — otherwise the
    // composite would sample a `blurC` left over from an earlier frame.
    const hasMaskTexture = masks.some((mask) => (mask.adjustments.texture ?? 0) !== 0)

    // ── Build the key that tracks whether the developed image and blurs are
    // still valid. When only the view (pan/zoom) changes, all of passes 0-3
    // produce the same output as the previous frame, so we can skip them and
    // only re-run the composite. ──
    const needsLargeBlur = adjustments.clarity !== 0 || adjustments.dehaze !== 0
    const needsSmallBlur = adjustments.texture !== 0 || hasMaskTexture
    const needsBlur = needsLargeBlur || needsSmallBlur
    const maskTextureKey = hasMaskTexture
      ? masks.map((m) => `${m.id}:${m.adjustments.texture ?? 0}`).join('|')
      : ''
    const newKey = `${adjustments.exposure}|${adjustments.contrast}|${adjustments.highlights}|${adjustments.shadows}|${adjustments.whites}|${adjustments.blacks}|${adjustments.temperature}|${adjustments.tint}|${adjustments.vibrance}|${adjustments.saturation}|${adjustments.template}|${adjustments.gradeShadowHue}|${adjustments.gradeShadowSat}|${adjustments.gradeShadowLum}|${adjustments.gradeMidHue}|${adjustments.gradeMidSat}|${adjustments.gradeMidLum}|${adjustments.gradeHighHue}|${adjustments.gradeHighSat}|${adjustments.gradeHighLum}|${adjustments.gradeBlending}|${adjustments.gradeBalance}|${adjustments.sharpness}|${adjustments.threshold}|${adjustments.colorNoise}|${adjustments.luminanceNoise}|${adjustments.luminanceDetail}|${adjustments.clarity}|${adjustments.dehaze}|${adjustments.texture}|mx(${Array.from(this.mixerUniforms(adjustments)).join(',')})|${needsBlur ? 'b' : 'n'}|${maskTextureKey}|${masks.length}|${masks.map((m) => `${m.id}:${m.version}:${m.refinementKey ?? ''}`).join(',')}`

    // Mask stacking alternates between developed and developed2. With two or
    // more masks it overwrites the original develop, so a brush redraw must
    // rebuild that base before applying the stack again.
    const cacheValid = viewOnly && !maskOnly && this.developedKey === newKey

    // Only re-run passes 0-3 when something in the pipeline has changed.
    if (!cacheValid) {
      // ── Pass 0: noise reduction, feeding the pipeline instead of the uploaded
      // texture. It runs FIRST because everything downstream amplifies noise:
      // exposure and shadows multiply it, clarity and the sharpen then lift
      // whatever survived. Denoise-then-sharpen is also the only order that works —
      // sharpening first turns noise into detail the filter can no longer tell
      // apart. Skipped entirely at 0, exactly like the clarity blurs below. ──
      const noise = denoiseParams(adjustments)
      let pipelineSource = this.texture
      if (noise.enabled) {
        // CACHED, and this is what makes the feature usable rather than just
        // correct. Alone in this pipeline, the denoise depends on nothing but its
        // own three sliders — not exposure, not curves, not crop, not masks — so
        // dragging any *other* slider reuses last frame's result and pays nothing.
        // Only moving a noise slider (or loading an image, which clears the key)
        // re-runs the passes. Without this, every frame would pay for the widest
        // filter in the pipeline.
        // Non-local means only earns its cost on the luminance half, and only if
        // the context can hold its accumulator — otherwise this stays the
        // interactive filter and the picture is merely less clean, not wrong.
        const quality =
          this.denoiseQuality === 'quality' && nlmParams(noise).enabled && this.ensureNlmTargets()
        const key = `${noise.colorRadius}|${noise.lumaRadius}|${noise.lumaSigmaRange}|${noise.detail}|${quality ? 'q' : 'p'}`
        if (this.denoiseKey !== key) {
          // blur1D and the pipeline pass bind the VAO themselves further down, but
          // this pass runs before either of them.
          gl.bindVertexArray(this.vao)
          // A small image may not have earned every level it asked for.
          const levels = Math.min(noise.pyramidLevels, this.pyramid.length)
          if (quality) {
            if (this.nlmJob === null || this.nlmJob.key !== key) {
              // Put the interactive filter's result up straight away, so the frame
              // is never showing stale pixels while the slow one is computed. It is
              // also the fallback if the job is abandoned half-way.
              this.runPreviewDenoise(noise, levels, blurA, blurB, denoised)
              this.startNlmJob(key)
            }
            // Only the last slice writes `denoised`; until then the key stays
            // unset, which is what keeps the frames coming.
            if (this.advanceNlmJob(noise, levels, blurA, blurB, blurC, denoised)) {
              this.denoiseKey = key
            }
          } else {
            // Any quality pass in flight was computing a picture for parameters
            // that no longer apply. Dropping it costs the work already done, and
            // finishing it would cost that plus the wrong answer.
            this.nlmJob = null
            this.runPreviewDenoise(noise, levels, blurA, blurB, denoised)
            this.denoiseKey = key
          }
        }
        pipelineSource = denoised.texture
      }

      // ── Pass 1: run the pixel pipeline into the developed target, at image
      // resolution and filling the whole quad (no letterbox here). ──
      gl.bindFramebuffer(gl.FRAMEBUFFER, developed.framebuffer)
      gl.viewport(0, 0, developed.width, developed.height)
      gl.useProgram(this.program)
      gl.bindVertexArray(this.vao)
      gl.uniform2f(this.uScale, 1, 1)
      // No flip either way: pass 0 preserves the uploaded texture's orientation, so
      // this is correct whether `pipelineSource` is the upload or the denoised FBO.
      gl.uniform1f(this.uFlipV, 0)
      gl.uniform1f(this.uExposure, adjustments.exposure)
      gl.uniform1f(this.uContrast, adjustments.contrast)
      gl.uniform1f(this.uHighlights, adjustments.highlights)
      gl.uniform1f(this.uShadows, adjustments.shadows)
      gl.uniform1f(this.uWhites, adjustments.whites)
      gl.uniform1f(this.uBlacks, adjustments.blacks)
      gl.uniform1f(this.uTemperature, adjustments.temperature)
      gl.uniform1f(this.uTemplate, adjustments.template)
      gl.uniform1f(this.uTint, adjustments.tint)
      gl.uniform1f(this.uVibrance, adjustments.vibrance)
      gl.uniform1f(this.uSaturation, adjustments.saturation)
      gl.uniform3f(
        this.uGradeShadow,
        adjustments.gradeShadowHue,
        adjustments.gradeShadowSat,
        adjustments.gradeShadowLum,
      )
      gl.uniform3f(this.uGradeMid, adjustments.gradeMidHue, adjustments.gradeMidSat, adjustments.gradeMidLum)
      gl.uniform3f(
        this.uGradeHigh,
        adjustments.gradeHighHue,
        adjustments.gradeHighSat,
        adjustments.gradeHighLum,
      )
      gl.uniform1f(this.uGradeBlending, adjustments.gradeBlending)
      gl.uniform1f(this.uGradeBalance, adjustments.gradeBalance)
      // Colour mixer: gather the flat per-channel keys into the shader's vec3
      // array, one (hue, sat, lum) triple per wedge channel in wheel order.
      gl.uniform3fv(this.uMixer, this.mixerUniforms(adjustments))
      // Texel size in UV space so the sharpen can reach its neighbours.
      gl.uniform2f(this.uTexel, 1 / this.imageWidth, 1 / this.imageHeight)
      gl.uniform1f(this.uSharpness, adjustments.sharpness)
      gl.uniform1f(this.uThreshold, adjustments.threshold)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, pipelineSource)
      gl.uniform1i(this.uImage, 0)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, this.curveLut)
      gl.uniform1i(this.uCurveLut, 1)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)

    }

    // A live brush stroke changes its mask texture and must rebuild the stack
    // and its dependent blur/composite inputs from a fresh base develop.
    if (!cacheValid || maskOnly) {
      // ── Mask stacking: re-develop the image once per mask with that mask's own
      // adjustments and blend by its alpha, ping-ponging between the two developed
      // targets. `finalDeveloped` ends up holding the fully-masked result; with no
      // masks it stays the base develop, so the passes below are unchanged. ──
      this.syncMasks(masks, maskAlphas)
      let finalDev: RenderTarget = developed
      if (masks.length > 0) {
        let src = developed
        let dst: RenderTarget = this.developed2
        gl.useProgram(this.maskProgram)
        gl.bindVertexArray(this.vao)
        gl.uniform2f(this.uMaskScale, 1, 1)
        gl.uniform2f(this.uMaskOffset, 0, 0)
        // No flip: this pass samples `developed` and its mask at the same vUv and
        // writes developed2 as a straight in-place copy, so with an empty mask it
        // is a no-op (developed2[v] == developed[v]) and the image never flips.
        gl.uniform1f(this.uMaskFlipV, 0)
        for (const mask of masks) {
          const entry = this.maskTargets.get(mask.id)
          if (entry === undefined) continue
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.framebuffer)
          gl.viewport(0, 0, dst.width, dst.height)
          gl.uniform1f(this.uMaskInvert, mask.invert ? 1 : 0)
          // Tone keys only: `texture` is a mask adjustment too, but this shader
          // cannot apply it (it needs a blur). It rides to the composite instead,
          // through the amount map built below.
          for (const key of MASK_TONE_KEYS) {
            gl.uniform1f(this.maskAdjLoc[key], mask.adjustments[key] ?? 0)
          }
          gl.activeTexture(gl.TEXTURE0)
          gl.bindTexture(gl.TEXTURE_2D, src.texture)
          gl.uniform1i(this.uMaskImage, 0)
          gl.activeTexture(gl.TEXTURE1)
          gl.bindTexture(gl.TEXTURE_2D, entry.target.texture)
          gl.uniform1i(this.uMaskTex, 1)
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
          // The result becomes the source for the next mask (ping-pong).
          const tmp = src
          src = dst
          dst = tmp
        }
        finalDev = src
      }
      this.finalDeveloped = finalDev

      // ── Passes 2-5: two separable Gaussian blurs of the developed image. ──
      // Large (clarity/dehaze) → blurB; small (texture) → blurC. blurA is the
      // shared H-pass scratch, reused once the large blur has consumed it.
      // Skipped when no local-contrast slider is active: the composite is then the
      // identity regardless of the (unused) blur textures, so 4 passes are saved.
      if (needsBlur) {
        const texelX = 1 / this.imageWidth
        const texelY = 1 / this.imageHeight
        const largeRadius = 40 // mid-sized structures (clarity/dehaze)
        const smallRadius = 8 // fine detail (texture)
        if (needsLargeBlur) {
          this.blur1D(this.finalDeveloped.texture, blurA, texelX, 0, largeRadius)
          this.blur1D(blurA.texture, blurB, 0, texelY, largeRadius)
        }
        if (needsSmallBlur) {
          this.blur1D(this.finalDeveloped.texture, blurA, texelX, 0, smallRadius)
          this.blur1D(blurA.texture, blurC, 0, texelY, smallRadius)
        }
      }

      // ── Amount map: only when a mask carries a Texture of its own. With none,
      // the composite keeps reading the plain `uTexture` uniform and this whole
      // branch — a target and one draw per contribution — never happens. ──
      if (hasMaskTexture) {
        this.buildAmountMap(masks, adjustments.texture, amountMap)
      }

      this.developedKey = newKey
    }

    // ── Pass 4: clarity composite (developed + blur) → canvas, letterboxed. ──
    // Shrink the quad on the axis that would otherwise overflow.
    const canvasAspect = canvasWidth / canvasHeight
    // Fold the crop and the orientation into the one UV remap the shader applies.
    // Falls back to the uploaded image's size until `setCrop` has run.
    const [transformWidth, transformHeight] = this.cropImageSize ?? [this.imageWidth, this.imageHeight]
    const uv = uvTransform(this.orientation, this.cropRegion, transformWidth, transformHeight, this.geometry)
    // Letterbox against the aspect as *displayed* (not the full frame's) so the
    // cropped region fills the canvas without stretching. A quarter turn stands
    // the frame on its end, so this is where a portrait/landscape swap lands.
    const imageAspect = uv.displayedAspect
    let scaleX = 1
    let scaleY = 1
    if (imageAspect > canvasAspect) {
      scaleY = canvasAspect / imageAspect
    } else {
      scaleX = imageAspect / canvasAspect
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, canvasWidth, canvasHeight)
    gl.clearColor(this.backdrop[0], this.backdrop[1], this.backdrop[2], 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.clearColor(0, 0, 0, 0)
    gl.useProgram(this.clarityProgram)
    // Bind the quad explicitly instead of inheriting whatever the previous pass
    // left bound. It used to come for free from pass 1, which made inserting a
    // pass in between (the amount map) enough to blank the canvas: no vertex
    // array means no attributes, nothing rasterised, and only the clear colour
    // reaches the screen — with no GL error to point at it.
    gl.bindVertexArray(this.vao)
    // Fold the interactive zoom into the letterbox scale and pan via uOffset, so
    // the fitted image scales around the canvas centre before being translated.
    gl.uniform2f(this.uClarityScale, scaleX * this.viewScale, scaleY * this.viewScale)
    gl.uniform2f(this.uClarityOffset, this.viewOffset[0], this.viewOffset[1])
    gl.uniform1f(this.uClarityFlipV, 1) // samples FBO textures: flip to cancel their inversion
    // Non-destructive crop + orientation: the shader remaps the quad onto this
    // UV region. Defaults to the identity transform until setCrop is called, so
    // passing them unconditionally is what keeps the image visible (an unset
    // matrix uniform would default to 0 and collapse the sample to a texel).
    gl.uniformMatrix2fv(this.uUvMatrix, false, uv.matrix)
    gl.uniform2f(this.uUvCenter, uv.center[0], uv.center[1])
    // Geometry: applied to the quad before the crop remap, lens applied after
    // it. Passed unconditionally for the same reason as the matrix above — an
    // unset mat3 uniform is all zeroes, which would divide by w = 0 and blank
    // the frame.
    gl.uniformMatrix3fv(this.uGeometry, false, uv.geometryMatrix)
    gl.uniform1f(this.uLensK1, uv.lens.k1)
    gl.uniform2f(this.uLensScale, uv.lens.scale[0], uv.lens.scale[1])
    gl.uniform1f(this.uClarity, adjustments.clarity)
    gl.uniform1f(this.uHighlightClipping, this.highlightClipping ? 1 : 0)
    gl.uniform1f(this.uShadowClipping, this.shadowClipping ? 1 : 0)
    gl.uniform1f(this.uDehaze, adjustments.dehaze)
    gl.uniform1f(this.uTexture, adjustments.texture)
    // Post-crop vignette. `imageAspect` is the *displayed* aspect, so it already
    // carries the crop and the quarter-turn axis swap — never rebuild it from
    // imageWidth/imageHeight or the oval stretches on a rotated frame.
    gl.uniform1f(this.uVignette, adjustments.vignette)
    gl.uniform1f(this.uVignetteMid, adjustments.vignetteMidpoint)
    gl.uniform1f(this.uVignetteFeather, adjustments.vignetteFeather)
    gl.uniform1f(this.uFrameAspect, imageAspect)
    // Backdrop for the letterbox corners a free angle uncovers. Only visible
    // while angleDeg ≠ 0; the shader returns it unprocessed (see the shader's
    // `inFrame` guard) so it stays the panel colour instead of collecting the
    // image's edge texels.
    gl.uniform3f(this.uBackdrop, this.backdrop[0], this.backdrop[1], this.backdrop[2])
    // Film grain. No extra pass and no size to compute here: the shader sizes
    // the cells as a fraction of the frame (and squares them with the same
    // `imageAspect`), which is what keeps the preview, the export and the preset
    // thumbnails looking alike no matter what resolution each one renders at.
    gl.uniform1f(this.uGrain, adjustments.grain)
    gl.uniform1f(this.uGrainSize, adjustments.grainSize)
    gl.uniform1f(this.uGrainRoughness, adjustments.grainRoughness)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.finalDeveloped!.texture)
    gl.uniform1i(this.uClarityDeveloped, 0)
    gl.activeTexture(gl.TEXTURE1)
    // The composite can sample both inputs even when one has zero weight.
    // Bind defined image data for an unused blur instead of an old scratch pass.
    gl.bindTexture(gl.TEXTURE_2D, needsLargeBlur ? blurB.texture : this.finalDeveloped!.texture)
    gl.uniform1i(this.uClarityBlur, 1)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, needsSmallBlur ? blurC.texture : this.finalDeveloped!.texture)
    gl.uniform1i(this.uClarityBlurSmall, 2)
    // Mask-editing overlay: tint the active mask's painted area so it's visible
    // regardless of its adjustments. Bind its alpha (or the image as a harmless
    // stand-in when there's no overlay) and gate with uOverlay.
    const overlayEntry = overlayMaskId === null ? undefined : this.maskTargets.get(overlayMaskId)
    const overlayMask = overlayMaskId === null ? undefined : masks.find((m) => m.id === overlayMaskId)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, overlayEntry?.target.texture ?? this.texture)
    gl.uniform1i(this.uOverlayMask, 3)
    gl.uniform1f(this.uOverlay, overlayEntry === undefined ? 0 : 1)
    gl.uniform1f(this.uOverlayInvert, overlayMask !== undefined && overlayMask.invert ? 1 : 0)
    // Local Texture. The map already folds the global slider in, so `uTexture`
    // above is ignored while it is in use; bind the image as a harmless
    // stand-in otherwise, exactly as the overlay does.
    gl.activeTexture(gl.TEXTURE4)
    gl.bindTexture(gl.TEXTURE_2D, hasMaskTexture ? amountMap.texture : this.texture)
    gl.uniform1i(this.uAmountMapTex, 4)
    gl.uniform1f(this.uUseAmountMap, hasMaskTexture ? 1 : 0)
    gl.uniform1f(this.uAmountRange, AMOUNT_MAP_RANGE)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    gl.bindVertexArray(null)
  }

  /**
   * Reads the developed image at thumbnail size for its histogram.
   *
   * The readback is synchronous and stalls the GPU until the frame is done, so
   * callers should use it sparingly (the canvas throttles it); it is never part
   * of the normal render path. The image is scaled into a persistent target
   * first, because reading a 24 MP frame directly would copy hundreds of
   * megabytes back to the CPU.
   */
  readDevelopedPreview(width = 256, height = 256): Uint8Array | null {
    const source = this.finalDeveloped
    if (source === null) return null
    const gl = this.gl
    const scale = Math.min(1, width / source.width, height / source.height)
    const w = Math.max(1, Math.round(source.width * scale))
    const h = Math.max(1, Math.round(source.height * scale))

    // Grow or shrink the scratch target when the image (or request) changes.
    if (this.histogramTarget === null || this.histogramTarget.width !== w || this.histogramTarget.height !== h) {
      if (this.histogramTarget !== null) deleteRenderTarget(gl, this.histogramTarget)
      this.histogramTarget = createRenderTarget(gl, w, h)
    }
    const target = this.histogramTarget

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, source.framebuffer)
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, target.framebuffer)
    gl.blitFramebuffer(
      0, 0, source.width, source.height,
      0, 0, w, h,
      gl.COLOR_BUFFER_BIT, gl.LINEAR,
    )
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer)
    const pixels = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    // Leave the canvas as the active draw target, as createRenderTarget does.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return pixels
  }

  /** Releases every GL resource. Call when the host canvas unmounts. */
  dispose(): void {
    const gl = this.gl
    if (this.developed !== null) {
      deleteRenderTarget(gl, this.developed)
    }
    if (this.blurA !== null) {
      deleteRenderTarget(gl, this.blurA)
    }
    if (this.blurB !== null) {
      deleteRenderTarget(gl, this.blurB)
    }
    if (this.blurC !== null) {
      deleteRenderTarget(gl, this.blurC)
    }
    if (this.developed2 !== null) {
      deleteRenderTarget(gl, this.developed2)
    }
    if (this.denoised !== null) {
      deleteRenderTarget(gl, this.denoised)
    }
    if (this.amountMap !== null) {
      deleteRenderTarget(gl, this.amountMap)
    }
    if (this.histogramTarget !== null) {
      deleteRenderTarget(gl, this.histogramTarget)
    }
    this.disposePyramid()
    this.disposeNlm()
    this.disposeMaskTargets()
    gl.deleteTexture(this.texture)
    gl.deleteTexture(this.curveLut)
    gl.deleteBuffer(this.buffer)
    gl.deleteVertexArray(this.vao)
    gl.deleteProgram(this.program)
    gl.deleteProgram(this.clarityProgram)
    gl.deleteProgram(this.blurProgram)
    gl.deleteProgram(this.denoiseProgram)
    gl.deleteProgram(this.downsampleProgram)
    gl.deleteProgram(this.mergeProgram)
    gl.deleteProgram(this.nlmDistanceProgram)
    gl.deleteProgram(this.nlmAccumulateProgram)
    gl.deleteProgram(this.nlmResolveProgram)
    gl.deleteProgram(this.maskProgram)
    gl.deleteProgram(this.amountProgram)
    gl.deleteProgram(this.brushProgram)
  }
}
