#version 300 es
precision highp float;
/*
 * Non-local means, part 2 of 3: finish the patch distance, weigh the candidate,
 * and add it to the running totals.
 *
 * The weight is `exp(−max(d² − 2σ², 0) / h²)` — see NLM_H in `nlm.ts` for why
 * the `2σ²` is subtracted and what `h` decides. σ follows the frame's brightness
 * curve, exactly as the bilateral's range term does, so the filter works harder
 * in the shadows where the noise actually is.
 *
 * The totals are carried through a ping-ponged texture rather than accumulated
 * with additive blending. Blending would save a fetch, but it is only guaranteed
 * on float targets by an extension this pass would then depend on, and the
 * fetch is free next to the patch work already done above it.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDistance;  // part 1's output for this candidate
uniform sampler2D uSource;    // the image, in its original state
uniform sampler2D uAccum;     // totals so far: (sum of w*luma, sum of w)
uniform vec2 uShift;          // this candidate's shift, in UV (see the note above)
uniform vec2 uTexel;          // 1 / image size
uniform float uSigma;         // measured noise sigma, before the brightness curve
uniform float uH;             // strength, as a multiple of sigma

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
const int PATCH = %%NLM_PATCH_RADIUS%%;

%%LUMA_SHAPE%%

void main() {
  float distance = 0.0;
  for (int i = -PATCH; i <= PATCH; i++) {
    distance += texture(uDistance, vUv + vec2(0.0, float(i) * uTexel.y)).r;
  }
  // A mean, not a sum: h is expressed in luma units, so the distance it is
  // compared against has to be per-pixel too, whatever the patch size.
  distance /= float(%%NLM_PATCH_PIXELS%%);

  float centre = dot(texture(uSource, vUv).rgb, LUMA);
  float sigma = max(uSigma * shapeAt(centre), 1e-5);
  float h = max(uH * sigma, 1e-5);
  // Two patches of the SAME signal, seen through independent noise, differ by
  // 2*sigma^2 on average. Subtracting it makes a true match score zero and take
  // a weight of 1, so the filter needs no threshold to average confidently.
  float excess = max(distance - 2.0 * sigma * sigma, 0.0);
  float weight = exp(-excess / (h * h));

  float neighbour = dot(texture(uSource, vUv + uShift).rgb, LUMA);
  vec2 totals = texture(uAccum, vUv).rg;
  fragColor = vec4(totals.r + weight * neighbour, totals.g + weight, 0.0, 1.0);
}
