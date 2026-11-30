#version 300 es
precision highp float;
/*
 * Local-contrast amount map: turns "how much texture" from a single uniform into
 * a per-pixel value, so masks can carry it.
 *
 * The idea rests on one property of the composite: texture enters it **linearly
 * in its amount** (`Lp = L + w * (… + textureAmt * Ds)`). Nothing requires
 * `textureAmt` to be a uniform — a texel works just as well. So this pass builds
 * `global + Σ (maskAlpha_i × maskTexture_i)` once, and the composite reads it.
 *
 * That is what keeps the cost flat. The alternative — blurring the image again
 * per mask so each mask pass could do its own unsharp mask — would add two
 * full-resolution passes per mask; this adds one trivial draw per mask and no
 * neighbourhood sampling at all. And because the composite still works off the
 * blur of the FINAL developed image, the result is the one you want.
 *
 * **Signed values in an RGBA8 target.** Amounts run -5..5 and a normalised
 * target cannot hold negatives, so positive and negative contributions
 * accumulate in SEPARATE channels (`.r` and `.g`) under additive blending, and
 * the composite takes `r - g`. Two things fall out of that for free: the clamp
 * to ±`RANGE` is the framebuffer's own saturation, and each channel keeps the
 * full 8 bits over 0..RANGE instead of splitting them around a 0.5 midpoint.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uMask;   // this mask's alpha (weight in .r); ignored when uUseMask = 0
uniform float uAmount;     // this contribution's slider value, -5..5
uniform float uInvert;     // 1 → the mask affects the area outside the selection
uniform float uUseMask;    // 0 → the global slider: full weight everywhere

// The encoding's full scale, and therefore the cap on the accumulated amount.
// Matches the sliders' own range: stacking a global +5 with a mask's +5 saturates
// here rather than running off to +10, where the effect is meaningless anyway.
// Interpolated from AMOUNT_MAP_RANGE so the decode in the composite cannot drift
// away from the encode here.
const float RANGE = %%AMOUNT_MAP_RANGE%%;

void main() {
  float weight = 1.0;
  if (uUseMask > 0.5) {
    weight = clamp(texture(uMask, vUv).r, 0.0, 1.0);
    weight = mix(weight, 1.0 - weight, uInvert);
  }
  float value = weight * uAmount / RANGE;   // -1..1
  // Split by sign; the caller draws these additively, one draw per contribution.
  // Alpha contributes 0 so repeated draws cannot saturate a channel nobody reads.
  fragColor = vec4(max(value, 0.0), max(-value, 0.0), 0.0, 0.0);
}
