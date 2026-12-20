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
 * One zone's tint and brightness, scaled by the pixel's share of that zone.
 *
 * The tint MULTIPLIES: at zero saturation hsvToRgb returns white, so a neutral
 * zone is identity, and a saturated zone cannot lift a black pixel to colour.
 * The luminance ADDS, so brightening reaches the darkest pixels a multiply
 * could never move. Both halves scale with `weight`, leaving a zone at rest
 * an exact identity even while the other two are active.
 */
vec3 tintZone(vec3 rgb, vec3 zone, float weight) {
  float saturation = clamp(zone.y / 100.0, 0.0, 1.0);
  vec3 tint = hsvToRgb(zone.x / 360.0, saturation, 1.0);
  vec3 tinted = mix(rgb, rgb * tint, weight * saturation);
  return tinted + weight * (zone.z / 100.0) * GRADE_LUM_RANGE;
}

/**
 * Splits the pixel between the three tonal zones, then tints and brightens
 * each one.
 *
 * Contract (docs/color-tab-implementation.md §4):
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
 * - An early-out when no zone is touched (saturations AND luminances, by
 *   absolute value) skips a pow-heavy block on most frames.
 */
vec3 applyGrading(vec3 rgb, vec3 shadow, vec3 mid, vec3 high, float blending, float balance) {
  // Luminances count too, by absolute value: darkening a zone with no tint is
  // an ordinary edit, and testing only the saturations would silently drop it.
  float touched = shadow.y + mid.y + high.y
    + abs(shadow.z) + abs(mid.z) + abs(high.z);
  if (touched <= 0.0) { return rgb; }

  // Clamped before the pow: after exposure a luma can exceed 1, and pow() of a
  // negative base is NaN — which paints the whole frame black with no GL error.
  float l = clamp(dot(rgb, LUMA), 0.0, 1.0);
  // Balance as a gamma remap rather than an offset: nothing clips, and 0 and 1
  // stay where they are. exp2() keeps the exponent positive for either sign of
  // balance, so pow(0.0, exponent) stays finite.
  float t = pow(l, exp2(-balance / 100.0 * GRADE_BALANCE_RANGE));
  float k = mix(GRADE_BLEND_MIN, GRADE_BLEND_MAX, blending / 100.0);
  float wS = pow(1.0 - t, k);
  float wH = pow(t, k);
  // By subtraction, so the three weights always sum to <= 1 with no normalising;
  // the max() is what stops a low blending from making it negative, which would
  // invert the midtone tint instead of dropping it.
  float wM = max(1.0 - wS - wH, 0.0);

  // Cascaded, but over ONE frozen set of weights taken from the incoming luma.
  // Recomputing them per zone would let the shadow tint shift which pixels the
  // midtone wheel considers midtones.
  vec3 graded = tintZone(rgb, shadow, wS);
  graded = tintZone(graded, mid, wM);
  graded = tintZone(graded, high, wH);
  return graded;
}
