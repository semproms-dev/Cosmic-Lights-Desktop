#version 300 es
precision highp float;
/*
 * Non-local means, part 1 of 3: the horizontal half of one candidate's patch
 * distance.
 *
 * Run once per candidate offset. It writes, for every pixel, the sum of squared
 * luma differences along a horizontal line of the patch between this pixel's
 * neighbourhood and the candidate's. Part 2 sums those lines vertically, which
 * completes the patch.
 *
 * **Why in two passes.** The patch sum is separable, and separating it is what
 * makes the filter affordable: a P×P patch costs `2P` fetches across two passes
 * instead of `P²` in one, and — far more importantly — every pixel's horizontal
 * line is reused by all P rows that overlap it, so the work per pixel stops
 * growing with the patch at all. Done naively, in one shader with four nested
 * loops, this filter needs hundreds of fetches per pixel and takes minutes on a
 * large frame.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;   // the image, in its original state
// This candidate's shift, in UV. NOT named uOffset: the shared vertex shader
// already has a uniform by that name, and a linked program has ONE uniform per
// name across its stages — writing this would have panned the quad as well.
uniform vec2 uShift;
uniform vec2 uTexel;         // 1 / image size

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const int PATCH = %%NLM_PATCH_RADIUS%%;

void main() {
  float sum = 0.0;
  for (int i = -PATCH; i <= PATCH; i++) {
    vec2 at = vUv + vec2(float(i) * uTexel.x, 0.0);
    float here = dot(texture(uSource, at).rgb, LUMA);
    float there = dot(texture(uSource, at + uShift).rgb, LUMA);
    sum += (here - there) * (here - there);
  }
  fragColor = vec4(sum, 0.0, 0.0, 1.0);
}
