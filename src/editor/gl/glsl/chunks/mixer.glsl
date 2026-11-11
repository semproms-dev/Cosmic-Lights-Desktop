/*
 * Colour mixer: eight wedges of the hue wheel, each with its own hue,
 * saturation and luminance shift.
 *
 * Only in the pipeline pass, not the mask one — it is a global control like the
 * grading wheels, and the mask shader would need eight more uniforms per mask.
 * If it ever goes local it plugs in as this same chunk, never a copy.
 *
 * MIX_RANGE and MIXER_CENTERS are interpolated from `adjustments.ts` so the
 * GLSL and the TypeScript wheel the UI renders cannot drift — the same trick
 * grading.glsl uses for its constants. Keep using them; do not redeclare your
 * own. hsvToRgb comes from grading.glsl, interpolated BEFORE this chunk.
 */
const float MIX_RANGE = %%MIX_RANGE%%;
const float MIXER_CENTERS[%%MIXER_COUNT%%] = float[%%MIXER_COUNT%%](%%MIXER_CENTERS%%);
const int MIXER_COUNT = %%MIXER_COUNT%%;

/**
 * Applies the colour-mixer shifts.
 *
 * Contract (docs/color-tab-implementation.md §4 — the reference implementation
 * this stub replaced is `git show HEAD:src/editor/gl/shaders.ts`):
 * - `channels[i]` is what the panel stores: x = hue shift, y = saturation
 *   shift, z = luminance shift, all -100..100 (MIX_RANGE at full travel).
 * - MIXER_CENTERS[i] is the hue in degrees that "owns" channel i — full
 *   influence at the centre, falling off toward the neighbours. A pixel near
 *   a boundary must be reached smoothly by its 2-3 nearest channels, not
 *   stepped.
 * - All 24 sliders at 0 is an EXACT identity — and worth an early-out, it
 *   skips a hue-convert plus an 8-channel loop on most frames.
 * - A truly grey pixel has no channel: its hue is undefined (RGB→hue of a
 *   flat colour is arbitrary), and letting an arbitrary channel's luminance
 *   shift brighten every grey pixel in the frame is the bug to avoid. Pastels
 *   still mix, by their true hue.
 * - Reference numbers from the old implementation: influence reached 0 at 40°
 *   from the centre, squared to sharpen; luminance could float the pixel's
 *   luma by ±35% relative at full travel, rescaling the whole colour vector
 *   rather than clipping it (so bright pixels land on white gradually, never
 *   in a clipped pop).
 */
vec3 applyMixer(vec3 rgb, vec3 channels[%%MIXER_COUNT%%]) {
  // TODO: reimplement. Identity stub, so the app runs without the colour maths.
  return rgb;
}
