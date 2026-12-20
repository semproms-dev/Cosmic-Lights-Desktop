import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import { colorMixerAdjustment } from '../src/editor/adjustments'
import { FRAGMENT_SHADER } from '../src/editor/gl/shaders'

// Compile the production colour functions and interpolated constants, replacing
// only main() so each input is a known pixel instead of a photograph/texture.
const colourSource = FRAGMENT_SHADER.slice(0, FRAGMENT_SHADER.indexOf('void main()'))
const blue = colorMixerAdjustment.findIndex(channel => channel.key === 'mixBlue')

const fragment = `${colourSource}
uniform vec3 uTestPixel;
void main() {
  vec3 rgb = applyPresence(uTestPixel, 0.0, uSaturation);
  fragColor = vec4(clamp(applyMixer(rgb, uMixer), 0.0, 1.0), 1.0);
}`

function sample(channel: number, shifts: [number, number, number], saturation = 100) {
  const channels = colorMixerAdjustment.flatMap((_, index) => index === channel ? shifts : [0, 0, 0])
  return { uTestPixel: [0, 0, 0.2], uSaturation: [saturation], 'uMixer[0]': channels }
}

const unrelated = colorMixerAdjustment.flatMap((channel, index) => {
  // Only test wedges that cannot influence a pure blue pixel.
  const distance = Math.min(Math.abs(channel.center - 240), 360 - Math.abs(channel.center - 240))
  if (distance < 40) return []
  return ([0, 1, 2] as const).map(axis => {
    const shifts: [number, number, number] = [0, 0, 0]
    shifts[axis] = 100
    return { name: `${channel.key}, axis ${axis}`, uniforms: sample(index, shifts) }
  })
})

const request = {
  fragment,
  samples: [
    sample(blue, [0, 0, 0]),
    sample(blue, [0, 0, 1]),
    sample(blue, [0, 0, 100]),
    sample(blue, [0, 0, -100]),
    sample(blue, [0, -100, 0], 0),
    sample(blue, [100, 0, 0], 0),
    ...unrelated.map(sample => sample.uniforms),
  ],
}
const directory = mkdtempSync(join(tmpdir(), 'cosmiclights-gpu-'))
const run = (() => {
  try {
    const requestPath = join(directory, 'pixels.json')
    writeFileSync(requestPath, JSON.stringify(request))
    return spawnSync('python3', [fileURLToPath(new URL('./helpers/gles_pixels.py', import.meta.url)), requestPath], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})()

// Missing system libraries are an explicit skip; GLSL errors fail the suite.
let unavailable: string | undefined
let pixels: number[][] = []
if (run.error && 'code' in run.error && run.error.code === 'ENOENT') {
  unavailable = 'Python 3 is unavailable'
} else {
  if (run.error || run.status !== 0) throw new Error(run.stderr || String(run.error))
  const result = JSON.parse(run.stdout) as { unavailable?: string; pixels?: number[][] }
  unavailable = result.unavailable
  pixels = result.pixels ?? []
  if (!unavailable && pixels.length !== 6 + unrelated.length) throw new Error('Missing GPU pixel results')
}
if (unavailable) console.warn(`GPU pixel tests skipped: ${unavailable}`)

const gpuTest = test.skipIf(Boolean(unavailable))

gpuTest('unrelated mixer channels preserve oversaturated blue pixels', () => {
  expect(pixels[0]).toEqual([0, 0, 98, 255])
  unrelated.forEach((sample, index) => {
    expect(pixels[6 + index], sample.name).toEqual(pixels[0])
  })
})

gpuTest('luminance-only edits preserve chroma outside the RGB gamut', () => {
  // A small nudge must not jump from 98 down to 51; full travel scales
  // the existing colour vector by 1.35 or 0.65, including negative channels.
  expect(Math.abs(pixels[1][2] - pixels[0][2])).toBeLessThanOrEqual(1)
  for (const [index, expected] of [[2, 133], [3, 64]]) {
    expect(Math.abs(pixels[index][2] - expected)).toBeLessThanOrEqual(1)
    expect(pixels[index].slice(0, 2)).toEqual([0, 0])
  }
})

gpuTest('the selected channel still applies saturation and hue edits', () => {
  expect(pixels[4]).toEqual([4, 4, 4, 255])
  expect(pixels[5][0]).toBeGreaterThan(0)
  expect(pixels[5][1]).toBe(0)
})
