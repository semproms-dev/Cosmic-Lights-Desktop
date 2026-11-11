/*
 * Colour grading: a tint per tonal zone, the three wheels of the Color panel.
 *
 * Only in the pipeline pass, not the mask one. Grading is global for now (so is
 * Lightroom's), and putting it in `MASK_FRAGMENT_SHADER` would mean eight more
 * uniforms evaluated once per mask per pixel. If it ever goes local it goes as
 * this same shared chunk, interpolated into both — never copied.
 *
 * The constants are interpolated from `colorGrading.ts` rather than retyped:
 * the TypeScript twin of these weights is what the tests exercise, and a
 * number that drifted between the two would be invisible here. Keep using
 * them; do not redeclare your own.
 */
const float GRADE_BLEND_MIN = %%GRADE_BLEND_MIN%%;
const float GRADE_BLEND_MAX = %%GRADE_BLEND_MAX%%;
const float GRADE_BALANCE_RANGE = %%GRADE_BALANCE_RANGE%%;
const float GRADE_LUM_RANGE = %%GRADE_LUM_RANGE%%;

/**
 * Branchless HSV→RGB. h, s and v are all 0..1.
 *
 * Provided as infrastructure: the mixer chunk relies on it too, so keep
 * exactly ONE definition across the two files — both are interpolated into
 * the same shader, and a second copy is a duplicate-definition compile error.
 * LUMA (Rec.709) is declared by the host shader before this chunk.
 */
vec3 hsvToRgb(float h, float s, float v) {
  vec3 p = abs(fract(vec3(h) + vec3(0.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return v * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), s);
}

/**
 * Splits the pixel between the three tonal zones, then tints and brightens
 * each one.
 *
 * Contract (docs/color-tab-implementation.md §4 — the reference implementation
 * this stub replaced is `git show HEAD:src/editor/gl/shaders.ts`):
 * - Each `zone` is what the panel stores: x = hue in degrees 0..360,
 *   y = saturation 0..100, z = luminance -100..100. A zone with y == 0 and
 *   z == 0 is an EXACT identity whatever its hue — the wheel's centre is the
 *   neutral.
 * - `blending` is 0..100 (rests at 50): how much the zones overlap.
 *   `balance` is -100..100 (rests at 0): shifts the split toward shadows
 *   (negative) or highlights (positive).
 * - Split the pixel's LUMA, clamped to 0..1 BEFORE any pow() — post-exposure
 *   luma can exceed 1 and pow() of a negative base is NaN, which paints the
 *   whole frame black with no GL error.
 * - The three zone weights must sum to <= 1, the midtone by subtraction and
 *   never negative (a negative midtone weight inverts the tint instead of
 *   dropping it). Freeze ONE set of weights from the incoming luma and
 *   cascade the three zones over it — recomputing them per zone would let the
 *   shadow tint shift which pixels the midtone wheel considers midtones.
 * - The tint multiplies (a multiply cannot lift a zero, keeping a tinted
 *   black black — the old code centred it as `rgb * tint * 2` because a
 *   zero-saturation tint is white); the luminance ADDS, scaled by
 *   GRADE_LUM_RANGE — a "brighten the shadows" edit must reach the darkest
 *   pixels, which is the one thing a multiply cannot do.
 * - Both halves of a zone scale with its weight, so a zone at rest is an
 *   identity even when the other two are active.
 * - An early-out when no zone is touched (saturations AND luminances, by
 *   absolute value) is worth it: it skips a pow-heavy block on most frames.
 */
vec3 applyGrading(vec3 rgb, vec3 shadow, vec3 mid, vec3 high, float blending, float balance) {
  // TODO: reimplement. Identity stub, so the app runs without the colour maths.
  return rgb;
}
