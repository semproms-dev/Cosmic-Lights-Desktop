#version 300 es
precision highp float;
/*
 * Non-local means, part 3 of 3: divide the totals and rebuild a picture.
 *
 * Luminance comes from the accumulation, chroma from whatever the chroma half of
 * the denoise produced, and the two are recombined through the shared opponent
 * space. That separation is the reason the quality pass costs what it costs and
 * no more: the expensive filter runs on one channel, the one the eye resolves.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uAccum;     // (sum of w*luma, sum of w)
uniform sampler2D uChroma;    // the frame with its chroma already cleaned
uniform sampler2D uOriginal;  // the untouched image, for the detail mix
uniform float uDetail;        // 0..1; original luminance mixed back in


%%YCC%%

void main() {
  vec4 chroma = texture(uChroma, vUv);
  vec3 result = toYcc(chroma.rgb);
  float original = dot(texture(uOriginal, vUv).rgb, LUMA);

  vec2 totals = texture(uAccum, vUv).rg;
  // The centre is one of the candidates and always weighs 1, so the total can
  // only be zero if the pass never ran. Falling back to the original then is
  // what keeps a skipped frame looking like the photo rather than like black.
  float filtered = totals.g > 0.0 ? totals.r / totals.g : original;

  result.x = mix(filtered, original, uDetail);
  fragColor = vec4(clamp(toRgb(result), 0.0, 1.0), chroma.a);
}
