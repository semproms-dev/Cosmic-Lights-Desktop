/*
 * The luma/chroma-opponent space every noise pass works in, shared by the three
 * shaders that touch chroma (the denoise itself, and the pyramid's merge).
 *
 * Interpolated rather than copied because the three MUST agree to the last
 * decimal: the pyramid subtracts one shader's chroma from another's, and a luma
 * weight that differed in the third decimal would leave that difference carrying
 * a sliver of luminance — visible as brightness mottling in exactly the flat
 * areas the pass exists to clean.
 *
 * Not BT.601 either: this is the minimal opponent pair, chosen for two
 * properties the filters depend on.
 *
 * 1. It is EXACTLY reversible. Each pass recomposes to RGB to write its FBO and
 *    the next decomposes again; a lossy round trip would show up as a colour
 *    cast rather than as noise reduction.
 * 2. Green is not stored — toRgb() solves it back out of the luma definition. So
 *    luminance is preserved by construction: touching Cb/Cr *cannot* change how
 *    bright a pixel is. That invariant is what makes a huge chroma radius safe,
 *    and it is what lets the pyramid rewrite chroma across a hundred pixels
 *    without the picture moving.
 */
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

/** RGB → (Y, Cb, Cr). */
vec3 toYcc(vec3 rgb) {
  float y = dot(rgb, LUMA);
  return vec3(y, rgb.b - y, rgb.r - y);
}

/** (Y, Cb, Cr) → RGB; green is solved from the luma definition, not stored. */
vec3 toRgb(vec3 ycc) {
  float r = ycc.x + ycc.z;
  float b = ycc.x + ycc.y;
  float g = (ycc.x - 0.2126 * r - 0.0722 * b) / 0.7152;
  return vec3(r, g, b);
}
