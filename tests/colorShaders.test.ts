import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

import { colorMixerAdjustment, MIXER_RANGE } from '../src/editor/adjustments'
import { GRADE_BLEND_MAX, GRADE_BLEND_MIN, GRADE_LUM_RANGE, zoneWeights } from '../src/editor/colorGrading'
import { FRAGMENT_SHADER, MASK_FRAGMENT_SHADER } from '../src/editor/gl/shaders'

/**
 * GLSL cannot run under jsdom, so the colour pipeline used to regress silently:
 * four functions were replaced by identity stubs and every Color slider kept
 * writing the store without moving a pixel. These tests pin the shader sources
 * to real implementations — in particular to their contracts at rest and to
 * the parameters they actually consume.
 */
function chunk(name: string): string {
  return readFileSync(
    new URL(`../src/editor/gl/glsl/chunks/${name}.glsl`, import.meta.url),
    'utf8',
  )
}

/** Text between a function's opening and its matching closing brace. */
function body(source: string, signature: string): string {
  const start = source.indexOf(signature)
  if (start === -1) throw new Error(`Missing signature: ${signature}`)
  const open = source.indexOf('{', start + signature.length)
  let depth = 0
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) return source.slice(open + 1, i)
  }
  throw new Error(`Unbalanced braces in ${signature}`)
}

const COLOUR_CHUNKS = ['white-balance', 'presence', 'grading', 'mixer']

test('no colour chunk is an identity stub', () => {
  for (const name of COLOUR_CHUNKS) {
    expect(chunk(name), name).not.toMatch(/TODO: reimplement|Identity stub/)
  }
})

test('composed shaders interpolate every colour chunk', () => {
  expect(FRAGMENT_SHADER).not.toContain('%%')
  expect(MASK_FRAGMENT_SHADER).not.toContain('%%')

  for (const signature of [
    'vec3 applyWhiteBalance(',
    'vec3 applyPresence(',
    'vec3 applyTemplate(',
    'vec3 applyGrading(',
    'vec3 applyMixer(',
  ]) {
    expect(FRAGMENT_SHADER, signature).toContain(signature)
  }

  // The mask pass shares white balance and presence with the pipeline: a fix in
  // one copy must not leave locally adjusted masks behind.
  expect(MASK_FRAGMENT_SHADER).toContain('rgb = applyWhiteBalance(rgb, uTemperature, uTint);')
  expect(MASK_FRAGMENT_SHADER).toContain('rgb = applyPresence(rgb, uVibrance, uSaturation);')
  expect(MASK_FRAGMENT_SHADER).not.toContain('vec3 applyGrading(')

  // Constants interpolated from TypeScript cannot drift from their twin.
  expect(FRAGMENT_SHADER).toContain(`const float GRADE_BLEND_MIN = ${GRADE_BLEND_MIN.toFixed(1)};`)
  expect(FRAGMENT_SHADER).toContain(`const float GRADE_BLEND_MAX = ${GRADE_BLEND_MAX.toFixed(1)};`)
  expect(FRAGMENT_SHADER).toContain(`const float GRADE_LUM_RANGE = ${GRADE_LUM_RANGE.toFixed(2)};`)
  expect(FRAGMENT_SHADER).toContain(`const float MIX_RANGE = ${MIXER_RANGE.toFixed(1)};`)
  expect(FRAGMENT_SHADER).toContain(`const int MIXER_COUNT = ${colorMixerAdjustment.length};`)
})

test('white balance consumes both sliders and rests at an exact identity', () => {
  const source = chunk('white-balance')
  const implementation = body(source, 'vec3 applyWhiteBalance(')
  expect(implementation).toContain('temperature == 0.0 && tint == 0.0')
  expect(implementation).toContain('rgb.r *= 1.0 + t * STRENGTH')
  expect(implementation).toContain('rgb.b *= 1.0 - t * STRENGTH')
  expect(implementation).toContain('rgb.g *= 1.0 - ti * STRENGTH')
})

test('presence treats vibrance and saturation differently', () => {
  const implementation = body(chunk('presence'), 'vec3 applyPresence(')
  expect(implementation).toContain('vibrance == 0.0 && saturation == 0.0')
  expect(implementation).toContain('dot(rgb, LUMA)')
  expect(implementation).toContain('v * vibrance_weight')
  expect(implementation).toContain('s + v * vibrance_weight')
})

test('grading splits the tonal zones and multiplies each tint', () => {
  const source = chunk('grading')
  const implementation = body(source, 'vec3 applyGrading(')
  expect(implementation).toContain('shadow.y + mid.y + high.y')
  expect(implementation).toContain('pow(l, exp2(-balance / 100.0 * GRADE_BALANCE_RANGE))')
  expect(implementation).toContain('tintZone(rgb, shadow, wS)')
  expect(implementation).toContain('tintZone(graded, mid, wM)')
  expect(implementation).toContain('tintZone(graded, high, wH)')

  const tint = body(source, 'vec3 tintZone(')
  // A centred tint (rgb * tint * 2.0) turns a saturated tint into a channel
  // killer; the contract calls for a plain multiply.
  expect(tint).toContain('mix(rgb, rgb * tint, weight * saturation)')
  expect(tint).not.toContain('rgb * tint * 2.0')
})

test('mixer weights the eight channels instead of returning the input', () => {
  const implementation = body(chunk('mixer'), 'vec3 applyMixer(')
  expect(implementation).toContain('abs(channels[index].x)')
  expect(implementation).toContain('hueDist(h, MIXER_CENTERS[index])')
  expect(implementation).toContain('hsvToRgb(h / 360.0, s, v)')
  expect(implementation).toContain('shifted * (targetLuma / newLuma)')
  // A grey pixel has no hue; the old implementation must not fall through to
  // an unconditional identity return at the end of the function.
  expect(implementation).not.toMatch(/return rgb;\s*$/)
})

test('the TypeScript zone split matches the GLSL contract', () => {
  for (const luma of [-1, 0, 0.25, 0.5, 0.75, 1, 1.5]) {
    for (const blending of [0, 50, 100]) {
      for (const balance of [-100, 0, 100]) {
        const weights = zoneWeights(luma, blending, balance)
        expect(weights.midtone).toBeGreaterThanOrEqual(0)
        expect(weights.shadow + weights.midtone + weights.highlight).toBeLessThanOrEqual(1)
      }
    }
  }

  const dark = zoneWeights(0.2, 50, 0)
  const bright = zoneWeights(0.8, 50, 0)
  expect(dark.shadow).toBeGreaterThan(dark.highlight)
  expect(bright.highlight).toBeGreaterThan(bright.shadow)
  expect(zoneWeights(0.5, 50, 100).highlight).toBeGreaterThan(zoneWeights(0.5, 50, -100).highlight)
})
