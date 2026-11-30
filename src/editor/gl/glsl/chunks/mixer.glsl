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
const float MIX_HUE_RANGE = 40.0;
const float MIX_LUM_RANGE = 0.35;

/**
 * RGB→hue in degrees 0..360 (the inverse of grading.glsl's hsvToRgb, which only
 * goes the other way). A flat colour has no hue and returns 0 — the caller
 * guards the grey case before trusting it.
 */
float rgbHue(vec3 rgb) {
  float mx = max(rgb.r, max(rgb.g, rgb.b));
  float mn = min(rgb.r, min(rgb.g, rgb.b));
  float c = mx - mn;
  if (c < 1e-5) { return 0.0; }
  float h;
  if (mx == rgb.r)      { h = mod((rgb.g - rgb.b) / c, 6.0); }
  else if (mx == rgb.g) { h = (rgb.b - rgb.r) / c + 2.0; }
  else                  { h = (rgb.r - rgb.g) / c + 4.0; }
  return h * 60.0;
}

/**
 * Shortest angular distance between two hues, in degrees 0..180. The wrap at
 * 360 is why a pixel near the red/magenta boundary is reached by both channels
 * smoothly instead of stepping.
 */
float hueDist(float a, float b) {
  float d = abs(a - b);
  return min(d, 360.0 - d);
}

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
  float touched = 0.0;

  //Iteration on all the graduation graphs adding all the values if they have been changed
  for(int index = 0; index < %%MIXER_COUNT%%; index++) {
    touched += abs(channels[index].x) + abs(channels[index].y) + abs(channels[index].z);
  }

  if (touched <= 0.0) { return rgb; }

  float h = rgbHue(rgb);
  float v = max(rgb.r, max(rgb.g, rgb.b));
  // Relative saturation, the form hsvToRgb expects: (max-min)/max, in [0,1].
  // Using the absolute excursion (max-min) instead over-saturates on the way
  // back, so an untouched channel's pixel does not survive the round trip.
  float s = v > 0.0 ? (v - min(rgb.r, min(rgb.g, rgb.b))) / v : 0.0;

  // A truly grey pixel has no colour to mix: its hue is arbitrary (rgbHue
  // returns 0, which lands on the red channel), so without this guard the red
  // channel's luminance shift would brighten every grey pixel in the frame.
  // Pastels (s just above the epsilon) still mix, by their true hue.
  if (s < 0.001) { return rgb; }

  // Luma of the untouched pixel, the anchor for the luminance shift below —
  // taken from the original colour, not the hue/sat-shifted one (RapidRAW).
  float originalLuma = dot(rgb, LUMA);

  // How strongly the pixel belongs to each of the eight wheel channels, then
  // normalised so what matters is a channel's share of the influence, not its
  // raw falloff value. "reference" numbers it up so the loop can reuse it.
  float rawRef[%%MIXER_COUNT%%];
  float totalRaw = 0.0;

  for(int index = 0; index < %%MIXER_COUNT%%; index++) {
    float w = max(1.0 - hueDist(h, MIXER_CENTERS[index]) / MIX_HUE_RANGE, 0.0);
    rawRef[index] = w * w;
    totalRaw += rawRef[index];
  }

  if (totalRaw <= 1e-5) { return rgb; }

  // Hue and saturation get weighted by how saturated the pixel is, luminance by
  // its saturation too but through a gentler ramp. That second weight is what
  // keeps the noisy hue of near-grey pixels out of the luminance shift — the
  // grain that a fixed-ratio luma rescale (or a raw v bump) would otherwise
  // amplify off the recovered chroma.
  float saturationMask = smoothstep(0.05, 0.20, s);
  float luminanceWeight = smoothstep(0.0, 1.0, s);

  float dh = 0.0;
  float ds = 0.0;
  float dl = 0.0;
  for (int i = 0; i < %%MIXER_COUNT%%; i++) {
    float normalizedInfluence = rawRef[i] / totalRaw;
    float hueSatInfluence = normalizedInfluence * saturationMask;
    float lumaInfluence = normalizedInfluence * luminanceWeight;
    dh += channels[i].x * hueSatInfluence;
    ds += channels[i].y * hueSatInfluence;
    dl += channels[i].z * lumaInfluence;
  }

  // Hue and saturation play out in HSV, keeping the original value "v" so the
  // chroma they produce stays honest. Hue is a signed wrap-around offset
  // (MIX_HUE_RANGE at full travel); saturation scales around 1.
  h = mod(h + dh / MIX_RANGE * MIX_HUE_RANGE, 360.0);
  s = clamp(s * (1.0 + ds / MIX_RANGE), 0.0, 1.0);
  vec3 shifted = hsvToRgb(h / 360.0, s, v);

  // Luminance then rescales that shifted colour to a relative luma target —
  // RapidRAW's approach, and the one that avoids both the white-dot clamp of an
  // additive offset and the grain of an unweighted ratio: the target floats the
  // whole vector by originalLuma * (1 + adjust) and every channel is scaled by
  // targetLuma / newLuma, so the chroma survives undivided and bright pixels
  // land on white gradually, never in a clipped pop.
  float newLuma = dot(shifted, LUMA);
  float targetLuma = max(originalLuma * (1.0 + dl / MIX_RANGE * MIX_LUM_RANGE), 0.0);
  if (newLuma < 1e-4) { return vec3(max(0.0, targetLuma)); }
  return shifted * (targetLuma / newLuma);


  return rgb;
}
