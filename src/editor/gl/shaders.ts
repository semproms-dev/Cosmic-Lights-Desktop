import {
  GRADE_BALANCE_RANGE,
  GRADE_BLEND_MAX,
  GRADE_BLEND_MIN,
  GRADE_LUM_RANGE,
} from '../colorGrading'
import { colorMixerAdjustment, MIXER_RANGE } from '../adjustments'
import { NOISE_LUMA_BINS } from '../noiseEstimate'
import { NLM_PATCH_PIXELS, NLM_PATCH_RADIUS } from '../nlm'

import vertexSrc from './glsl/vertex.vert.glsl?raw'
import claritySrc from './glsl/clarity.frag.glsl?raw'
import blurSrc from './glsl/blur.frag.glsl?raw'
import denoiseSrc from './glsl/denoise.frag.glsl?raw'
import downsampleSrc from './glsl/downsample.frag.glsl?raw'
import pyramidMergeSrc from './glsl/pyramid-merge.frag.glsl?raw'
import nlmDistanceSrc from './glsl/nlm-distance.frag.glsl?raw'
import nlmAccumulateSrc from './glsl/nlm-accumulate.frag.glsl?raw'
import nlmResolveSrc from './glsl/nlm-resolve.frag.glsl?raw'
import pipelineSrc from './glsl/pipeline.frag.glsl?raw'
import maskSrc from './glsl/mask.frag.glsl?raw'
import amountMapSrc from './glsl/amount-map.frag.glsl?raw'
import brushVertexSrc from './glsl/brush.vert.glsl?raw'
import brushFragmentSrc from './glsl/brush.frag.glsl?raw'
import gradientVertexSrc from './glsl/gradient.vert.glsl?raw'
import gradientFragmentSrc from './glsl/gradient.frag.glsl?raw'
import radialSrc from './glsl/radial.frag.glsl?raw'
import exposureSrc from './glsl/chunks/exposure.glsl?raw'
import contrastSrc from './glsl/chunks/contrast.glsl?raw'
import whiteBalanceSrc from './glsl/chunks/white-balance.glsl?raw'
import presenceSrc from './glsl/chunks/presence.glsl?raw'
import gradingSrc from './glsl/chunks/grading.glsl?raw'
import mixerSrc from './glsl/chunks/mixer.glsl?raw'
import yccSrc from './glsl/chunks/ycc.glsl?raw'
import lumaShapeSrc from './glsl/chunks/luma-shape.glsl?raw'

/**
 * GLSL sources for the editor pipeline. WebGL2 (`#version 300 es`).
 *
 * The sources themselves live in `glsl/` as `.glsl` files, imported here with
 * Vite's `?raw` (the file's text, verbatim). Each pass gets one file — named
 * `*.vert.glsl` / `*.frag.glsl` — and the pieces several passes share verbatim
 * (the exposure, contrast, white-balance and presence maths, the denoiser's
 * opponent space, the noise curve) live in `glsl/chunks/` so they are
 * interpolated into every consumer rather than copied: a fix that lands in only
 * one copy is exactly the bug this layout exists to make impossible.
 *
 * The vertex shader draws a single full-screen quad and scales it in clip space
 * so the image keeps its aspect ratio (letterboxed) inside the canvas. The
 * pipeline fragment shader is the pixel pipeline: tone (exposure/contrast/zones),
 * colour (white balance + presence), tone curves (a per-channel LUT texture) and
 * details (unsharp mask + threshold). Every point-wise adjustment plugs in as
 * another uniform and a couple of lines; the details group is the first that
 * samples neighbouring texels (see `uTexel`).
 */

/**
 * Fills a `.glsl` source's `%%KEY%%` placeholders from `values`, so the numbers
 * the GLSL needs stay declared once in TypeScript and interpolated — never
 * retyped — into the shader (see GRADING_GLSL for why that matters).
 *
 * Both failure modes throw at module load, i.e. on app start, not at some later
 * frame: a placeholder with no value (typo on either side) and a leftover `%%`
 * (a malformed token the regex could not match, which would otherwise reach
 * the GLSL compiler and die there with a far worse message).
 */
function glsl(source: string, values: Record<string, string>): string {
  const composed = source.replace(/%%(\w+)%%/g, (token, key: string) => {
    const value = values[key]
    if (value === undefined) {
      throw new Error(`GLSL placeholder ${token} has no value`)
    }
    return value
  })
  const leftover = composed.indexOf('%%')
  if (leftover !== -1) {
    throw new Error(`GLSL source has an unmatched placeholder near: ${composed.slice(leftover, leftover + 40)}`)
  }
  return composed
}

/**
 * Shared chunks, composed once here. Each one documents, inside the file, why it
 * is shared and what depends on the sharing.
 */
const EXPOSURE_GLSL = exposureSrc
const CONTRAST_GLSL = contrastSrc
const WHITE_BALANCE_GLSL = whiteBalanceSrc
const PRESENCE_GLSL = presenceSrc
const GRADING_GLSL = glsl(gradingSrc, {
  GRADE_BLEND_MIN: GRADE_BLEND_MIN.toFixed(1),
  GRADE_BLEND_MAX: GRADE_BLEND_MAX.toFixed(1),
  GRADE_BALANCE_RANGE: GRADE_BALANCE_RANGE.toFixed(1),
  GRADE_LUM_RANGE: GRADE_LUM_RANGE.toFixed(2),
})
const MIXER_GLSL = glsl(mixerSrc, {
  MIX_RANGE: MIXER_RANGE.toFixed(1),
  MIXER_COUNT: String(colorMixerAdjustment.length),
  MIXER_CENTERS: colorMixerAdjustment.map((m) => m.center.toFixed(1)).join(', '),
})
const YCC_GLSL = yccSrc
const LUMA_SHAPE_GLSL = glsl(lumaShapeSrc, { NOISE_LUMA_BINS: String(NOISE_LUMA_BINS) })

/** Full-screen quad; `uScale` letterboxes the image to preserve its aspect. */
export const VERTEX_SHADER = vertexSrc

/**
 * Composite pass (final blit to the canvas): local contrast, dehaze, vignette,
 * grain and the mask-editing overlay. See glsl/clarity.frag.glsl.
 */
export const CLARITY_FRAGMENT_SHADER = claritySrc

/** Separable Gaussian blur, the base of the local-contrast effects. See glsl/blur.frag.glsl. */
export const BLUR_FRAGMENT_SHADER = blurSrc

/** Fused chroma+luma noise reduction, one 1D pass. See glsl/denoise.frag.glsl. */
export const DENOISE_FRAGMENT_SHADER = glsl(denoiseSrc, {
  YCC: YCC_GLSL,
  LUMA_SHAPE: LUMA_SHAPE_GLSL,
})

/** Quarter-size downsample of the chroma pyramid. See glsl/downsample.frag.glsl. */
export const DOWNSAMPLE_FRAGMENT_SHADER = downsampleSrc

/** Folds a cleaned coarser pyramid level back into a finer one. See glsl/pyramid-merge.frag.glsl. */
export const PYRAMID_MERGE_FRAGMENT_SHADER = glsl(pyramidMergeSrc, { YCC: YCC_GLSL })

/** Non-local means, part 1 of 3: the horizontal patch distance. See glsl/nlm-distance.frag.glsl. */
export const NLM_DISTANCE_FRAGMENT_SHADER = glsl(nlmDistanceSrc, {
  NLM_PATCH_RADIUS: String(NLM_PATCH_RADIUS),
})

/** Non-local means, part 2 of 3: weigh and accumulate one candidate. See glsl/nlm-accumulate.frag.glsl. */
export const NLM_ACCUMULATE_FRAGMENT_SHADER = glsl(nlmAccumulateSrc, {
  NLM_PATCH_RADIUS: String(NLM_PATCH_RADIUS),
  NLM_PATCH_PIXELS: String(NLM_PATCH_PIXELS),
  LUMA_SHAPE: LUMA_SHAPE_GLSL,
})

/** Non-local means, part 3 of 3: divide the totals, rebuild the picture. See glsl/nlm-resolve.frag.glsl. */
export const NLM_RESOLVE_FRAGMENT_SHADER = glsl(nlmResolveSrc, { YCC: YCC_GLSL })

/**
 * Pixel pipeline: exposure → highlights → shadows → whites → blacks → contrast
 * → temp/tint → vibrance → saturation → colour grading → curves →
 * sharpness/threshold. See glsl/pipeline.frag.glsl.
 */
export const FRAGMENT_SHADER = glsl(pipelineSrc, {
  MIXER_COUNT: String(colorMixerAdjustment.length),
  EXPOSURE: EXPOSURE_GLSL,
  CONTRAST: CONTRAST_GLSL,
  WHITE_BALANCE: WHITE_BALANCE_GLSL,
  PRESENCE: PRESENCE_GLSL,
  GRADING: GRADING_GLSL,
  MIXER: MIXER_GLSL,
})

/** Local-adjustment mask pass: this mask's tone+colour delta. See glsl/mask.frag.glsl. */
export const MASK_FRAGMENT_SHADER = glsl(maskSrc, {
  EXPOSURE: EXPOSURE_GLSL,
  CONTRAST: CONTRAST_GLSL,
  WHITE_BALANCE: WHITE_BALANCE_GLSL,
  PRESENCE: PRESENCE_GLSL,
})

/** The amount map's full scale, so the decode in the composite cannot drift from the encode. */
export const AMOUNT_MAP_RANGE = 5

/** Local-contrast amount map: the per-pixel texture amount. See glsl/amount-map.frag.glsl. */
export const AMOUNT_MAP_FRAGMENT_SHADER = glsl(amountMapSrc, {
  AMOUNT_MAP_RANGE: AMOUNT_MAP_RANGE.toFixed(1),
})

/** Brush stamp, vertex stage. See glsl/brush.vert.glsl. */
export const BRUSH_VERTEX_SHADER = brushVertexSrc

/** Brush stamp, fragment stage. See glsl/brush.frag.glsl. */
export const BRUSH_FRAGMENT_SHADER = brushFragmentSrc

/** Linear-gradient rasteriser, vertex stage. See glsl/gradient.vert.glsl. */
export const GRADIENT_VERTEX_SHADER = gradientVertexSrc

/** Linear-gradient rasteriser, fragment stage. See glsl/gradient.frag.glsl. */
export const GRADIENT_FRAGMENT_SHADER = gradientFragmentSrc

/** Radial-gradient rasteriser, fragment stage. See glsl/radial.frag.glsl. */
export const RADIAL_FRAGMENT_SHADER = radialSrc
