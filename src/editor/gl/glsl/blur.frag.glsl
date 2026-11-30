#version 300 es
precision highp float;
/*
 * One 1D pass of a separable Gaussian blur. Run it twice (horizontal then
 * vertical, via `uDirection`) to get a full 2D blur at cost 2·r instead of r².
 * `uDirection` is the per-texel step along the blur axis: (1/w, 0) horizontal,
 * (0, 1/h) vertical. `uRadius` is the truncation radius in texels (≈ 3·sigma).
 * This is the large-radius blur clarity/dehaze/texture are built on.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uDirection;
uniform float uRadius;

// Hard cap on taps per side (compile-time loop bound); samples beyond uRadius
// are skipped, so the effective radius is driven by the uniform.
const int MAX_RADIUS = 48;

void main() {
  // sigma = radius/3 so the Gaussian has decayed to ~1% at the truncation edge.
  float sigma = max(uRadius / 3.0, 1e-4);
  float twoSigma2 = 2.0 * sigma * sigma;
  vec3 sum = vec3(0.0);
  float wsum = 0.0;
  for (int i = -MAX_RADIUS; i <= MAX_RADIUS; i++) {
    if (float(abs(i)) > uRadius) { continue; }
    float w = exp(-float(i * i) / twoSigma2);
    sum += texture(uSource, vUv + uDirection * float(i)).rgb * w;
    wsum += w;
  }
  fragColor = vec4(sum / wsum, 1.0);
}
