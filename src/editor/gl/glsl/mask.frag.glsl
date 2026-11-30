#version 300 es
precision highp float;
/*
 * Local-adjustment mask pass. Reads the current developed image (`uImage`),
 * applies this mask's own tone+colour adjustments (the same Basic+Color maths as
 * the main pipeline — no curves, no sharpen: those stay global), then blends the
 * adjusted result over the untouched input weighted by the mask's alpha
 * (`uMask`, single channel). Run once per mask, stacking on the previous result.
 *
 * The tone/colour adjustments are the SAME shared chunks the main pipeline
 * interpolates (exposure, contrast, white balance, presence — no curves, no
 * sharpen, no templates/grading/mixer: those stay global): masks re-develop
 * the already-developed pixels, so their sliders act as a *local delta* on
 * top of the global grade, and the two must never drift apart — which is why
 * the white-balance and presence maths live in chunks/ rather than inline
 * here.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uImage;   // current developed image (input to this mask)
uniform sampler2D uMask;    // this mask's alpha (weight in .r)
uniform float uInvert;      // 1.0 → affect the area OUTSIDE the selection
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uTemperature;
uniform float uTint;
uniform float uVibrance;
uniform float uSaturation;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
%%EXPOSURE%%
%%CONTRAST%%
%%WHITE_BALANCE%%
%%PRESENCE%%

void main() {
  vec4 texel = texture(uImage, vUv);
  vec3 base = texel.rgb;
  vec3 rgb = applyExposure(base, uExposure);
  float hi = uHighlights / 100.0;
  float sh = uShadows / 100.0;
  float wh = uWhites / 100.0;
  float bl = uBlacks / 100.0;
  float luma = clamp(dot(rgb, LUMA), 0.0, 1.0);
  float dark = 1.0 - luma;
  rgb += hi * 0.25 * (luma * luma);
  rgb += sh * 0.25 * (dark * dark);
  rgb += wh * 0.25 * (luma * luma * luma * luma);
  rgb += bl * 0.25 * (dark * dark * dark * dark);
  rgb = applyContrast(rgb, uContrast);
  // Same shared colour maths as the main pipeline, as a local delta.
  rgb = applyWhiteBalance(rgb, uTemperature, uTint);
  rgb = applyPresence(rgb, uVibrance, uSaturation);
  rgb = clamp(rgb, 0.0, 1.0);

  // Mask weight, optionally inverted, gates the whole local adjustment.
  float w = clamp(texture(uMask, vUv).r, 0.0, 1.0);
  w = mix(w, 1.0 - w, uInvert);
  fragColor = vec4(mix(base, rgb, w), texel.a);
}
