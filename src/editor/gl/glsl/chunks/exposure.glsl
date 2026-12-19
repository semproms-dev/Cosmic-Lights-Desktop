/*
 * Exposure, shared verbatim by the two shaders that develop pixels: the pipeline
 * pass and the per-mask pass. Interpolated into both rather than copied, because
 * their tone blocks are already twin copies and a fix that lands in only one of
 * them means a mask that exposes differently from the global slider.
 *
 * **Why this is not a multiply.** `decodeRaw` takes libraw's 8-bit output, which
 * already carries its display gamma (≈2.2). Scaling those numbers directly — what
 * `rgb * exp2(ev)` used to do — is wrong twice over:
 *
 * 1. It over-delivers by the gamma. Doubling a gamma-encoded value multiplies the
 *    LIGHT by 2^2.2 ≈ 4.6, so "+1 stop" on the slider was really ~2.2 stops and
 *    the ±5 range spanned ±11 stops of exposure. Nobody needs 11.
 * 2. It clips almost immediately. A midtone at 0.5 hit pure white at +1.0 on the
 *    slider and a highlight at 0.8 at +0.32, which left barely a fifth of the
 *    travel usable before the frame went white.
 *
 * So: undo the gamma, scale in linear light, roll the highlights off, put the
 * gamma back. There is still no headroom to *recover* — the file arrives already
 * clipped at 8 bits — but the slider now means what it says and degrades softly.
 */
// libraw's default output curve is Rec.709-ish rather than exactly sRGB, so 2.2
// is an approximation either way; the residual error is far below the 2.2x the
// old gamma-space multiply was off by.
const float EXPOSURE_GAMMA = 2.2;
// Where the highlight rolloff starts, in LINEAR light. Below this, exposure is a
// plain multiply and nothing is touched. 0.9 per the table in
// docs/exposure-response.technical.md: high enough that an already-blown white
// only settles to 249/255, low enough to leave real compression room.
const float EXPOSURE_KNEE = 0.9;
// How fast the shoulder fades in with the lift (full strength at 1/this stops).
const float EXPOSURE_ROLL_IN = 2.0;

/**
 * Soft shoulder: identity up to the knee, then an asymptote at 1.0, so bright
 * areas keep their gradients instead of flattening into one white blob.
 *
 * The hyperbola is chosen for being **C¹ at the knee** — it passes through
 * exactly (k, k) with a slope of exactly 1 — so no seam shows where compression
 * starts. That seam is what betrays a naive soft clip, and it shows up as a band
 * across a sky's gradient. Reinhard's x/(1+x) is the tempting alternative and is
 * wrong here: it is the identity nowhere, so it would restyle every photo.
 */
float shoulderCurve(float x) {
  if (x <= EXPOSURE_KNEE) { return x; }
  float head = 1.0 - EXPOSURE_KNEE;
  return 1.0 - head * head / (x + 1.0 - 2.0 * EXPOSURE_KNEE);
}

/** Exposure in stops, applied in linear light with a highlight rolloff. */
vec3 applyExposure(vec3 c, float ev) {
  // vec3 c --> color, ev --> slider's value
  // Exact identity at rest — and the early out also skips two pow() per pixel on
  // every frame where the slider has not been touched.
  if (ev == 0.0) { return c; }
  //Let's undo the gamma enconding (usually 2.2)
  vec3 lin = pow(max(c, 0.0), vec3(EXPOSURE_GAMMA)) * exp2(ev);
  float peak = max(lin.r, max(lin.g, lin.b));
  if (peak > EXPOSURE_KNEE) {
    // Scale all three channels by the SAME factor. Compressing them
    // independently is what sends a blown sky cyan: the channels reach the
    // shoulder at different points and the hue drifts as they do.
    //
    // Faded in with the lift over the first half stop, which is where this
    // diverges from the doc: there the shoulder is always on, and the price is
    // that a blown white drops to 249/255 even with exposure at 0. Ramping it
    // instead keeps rest EXACTLY untouched — no restyling of saved edits, the
    // same rule the noise defaults follow — and the ramp is short enough that
    // full protection is in place well before anything is near clipping.
    float rolled = mix(peak, shoulderCurve(peak), clamp(ev * EXPOSURE_ROLL_IN, 0.0, 1.0));
    lin *= rolled / peak;
  }
  //Apply the gamma again before returning the picture
  return pow(max(lin, 0.0), vec3(1.0 / EXPOSURE_GAMMA));
}
