/*
 * The frame's brightness-noise curve and the lookup into it, shared by every
 * pass whose strength has to follow the tone scale — the bilateral, the chroma
 * guard and the non-local means.
 *
 * Interpolated rather than copied for the same reason as ycc.glsl: the preview
 * filter and the quality filter must read the curve identically, or letting go
 * of the slider would visibly re-balance the picture between the shadows and the
 * highlights instead of just cleaning it better.
 */
// How the frame's luma noise is distributed across brightness, measured at load
// (estimateNoise) and normalised so its average is 1. See shapeAt().
uniform float uLumaShape[%%NOISE_LUMA_BINS%%];

/**
 * The measured noise multiplier at a given luma, interpolated between band
 * centres so the filter's strength varies smoothly rather than in eight steps.
 *
 * Bands are centred at (i + 0.5) / N, hence the half-band shift: sampling at a
 * band's own centre must return that band's value exactly, or a flat curve would
 * come back tilted.
 */
float shapeAt(float y) {
  float bins = float(%%NOISE_LUMA_BINS%%);
  float t = clamp(y, 0.0, 1.0) * bins - 0.5;
  float lower = clamp(floor(t), 0.0, bins - 1.0);
  float upper = min(lower + 1.0, bins - 1.0);
  return mix(uLumaShape[int(lower)], uLumaShape[int(upper)], clamp(t - lower, 0.0, 1.0));
}
