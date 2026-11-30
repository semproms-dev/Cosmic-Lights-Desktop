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
  float v = vibrance / 100.0;
  float s = saturation / 100.0;

  float luma = dot(rgb, LUMA);
  vec3 luma_col = vec3(luma);

  float v_max = max(rgb.r, (max(rgb.b, rgb.g)));
  float v_min = min(rgb.r, (min(rgb.b, rgb.g)));
  float current_sat = v_max - v_min;

  float vibrance_weight = 1.0 - current_sat;

  float total_adjustment = s + (v * vibrance_weight);

  return luma_col + (rgb -  luma_col) * (1.0 +  total_adjustment);
}
