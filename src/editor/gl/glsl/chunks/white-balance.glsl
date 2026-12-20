/*
 * White balance: temperature and tint, the first pair of the Color section.
 *
 * SHARED by the pipeline pass and every mask pass: masks carry their own local
 * copy of these two sliders (see MASK_TONE_KEYS), and a mask that balances
 * differently from the global slider is exactly the drift this chunk exists to
 * make impossible. One implementation, two consumers.
 *
 * Contract (docs/color-tab-implementation.md §4):
 * - `temperature` and `tint` arrive as the store's raw slider values,
 *   -100..100 each. Normalise them HERE, not at the call sites.
 * - temperature moves along the blue<->yellow axis: positive is warm (more
 *   red, less blue), negative is cool. tint moves along the green<->magenta
 *   axis: positive pulls toward magenta.
 * - Both at 0 is an EXACT identity — the untouched photo must survive bit for
 *   bit, the same rest rule every other slider follows.
 * - Applied after the tone sliders and before presence; the order is part of
 *   the behaviour (see pipeline.frag.glsl).
 * - LUMA (Rec.709) is already declared by the host shader before this chunk.
 */
vec3 applyWhiteBalance(vec3 rgb, float temperature, float tint) {
  // Rest must survive bit for bit: even clamping can change a pixel whose
  // exposure pushed it outside [0, 1], so leave it entirely alone at zero.
  if (temperature == 0.0 && tint == 0.0) { return rgb; }

  float t = temperature / 100.0; // -1..1
  float ti = tint / 100.0; // -1..1
  const float STRENGTH = 0.3;

  // Temperature: positive is warm — more red, less blue.
  rgb.r *= 1.0 + t * STRENGTH;
  rgb.b *= 1.0 - t * STRENGTH;

  // Tint: positive pulls green down, toward magenta.
  rgb.g *= 1.0 - ti * STRENGTH;

  return clamp(rgb, 0.0, 1.0);
}
