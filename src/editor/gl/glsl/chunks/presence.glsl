/*
 * Presence: vibrance and saturation, the second pair of the Color section.
 *
 * SHARED by the pipeline pass and every mask pass, for the same reason as
 * white-balance.glsl: the mask sliders are a local delta of these two, and the
 * two consumers must not drift apart.
 *
 * Contract (docs/color-tab-implementation.md §4):
 * - `vibrance` and `saturation` arrive as the store's raw slider values,
 *   -100..100 each. Normalise them HERE.
 * - The two must differ visibly on a colourful photo at the same value — that
 *   difference is the whole point of having both: vibrance boosts the MUTED
 *   pixels more (it protects the already-saturated ones), saturation scales
 *   every pixel uniformly.
 * - Both at 0 is an EXACT identity.
 * - The luma any blend pivots on is the CURRENT pixel's, computed after the
 *   white balance — not the zone luma the tone sliders used, which is frozen
 *   pre-WB — and unclamped, so the blend can preserve luma exactly.
 * - LUMA (Rec.709) is already declared by the host shader before this chunk.
 */
vec3 applyPresence(vec3 rgb, float vibrance, float saturation) {
  // Exact identity at rest — and it also skips the dot product on the many
  // frames where neither slider has been touched. A round trip through the
  // luma blend is not bit-exact, so returning `rgb` cannot be left to the maths.
  if (vibrance == 0.0 && saturation == 0.0) { return rgb; }

  float v = vibrance / 100.0;
  float s = saturation / 100.0;

  float luma = dot(rgb, LUMA);
  vec3 luma_col = vec3(luma);

  float v_max = max(rgb.r, max(rgb.g, rgb.b));
  float v_min = min(rgb.r, min(rgb.g, rgb.b));
  float current_sat = v_max - v_min;

  // Vibrance favours the muted pixels; saturation is the same boost for all.
  float vibrance_weight = 1.0 - current_sat;
  float total_adjustment = s + v * vibrance_weight;

  return luma_col + (rgb - luma_col) * (1.0 + total_adjustment);
}
