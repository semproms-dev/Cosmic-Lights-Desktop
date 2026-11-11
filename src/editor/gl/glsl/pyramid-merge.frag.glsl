#version 300 es
precision highp float;
/*
 * Folds a coarser pyramid level's cleaned channels back into a finer one.
 *
 * The operation is a one-level Laplacian correction:
 *
 *     out = fine + (coarseClean − coarseNoisy)
 *
 * and the parenthesis is the point. It is *only* what the coarse denoise
 * changed — the slow mottle it removed — upsampled. Everything finer than the
 * coarse level cancels between the two terms, so every edge and detail in
 * `uFine` survives untouched.
 *
 * The tempting alternative, mixing toward the upsampled coarse level, would
 * instead *replace* fine content with blurred content: on chroma that is how a
 * denoiser bleeds red past a lip or a sign, and on luma it is how it turns a
 * face to wax.
 *
 * `uChannels` picks which of (Y, Cb, Cr) the correction touches, so one program
 * serves both pyramids: `(0,1,1)` for the colour one, `(1,0,0)` for the
 * luminance one. Whichever is not selected passes through *bit for bit*, which
 * is what keeps the two from interfering — the colour pyramid provably cannot
 * change a brightness, and the luminance one provably cannot shift a hue.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uFine;          // this level, already denoised at its own scale
uniform sampler2D uCoarseClean;   // the level below, denoised
uniform sampler2D uCoarseNoisy;   // the level below, before its denoise
uniform vec3 uChannels;           // which of (Y, Cb, Cr) the correction applies to

%%YCC%%

void main() {
  vec4 fine = texture(uFine, vUv);
  vec3 result = toYcc(fine.rgb);
  // Both coarse levels are sampled at the same vUv and stretched by the GPU's
  // LINEAR filtering, which is the upsample: no explicit interpolation pass.
  vec3 clean = toYcc(texture(uCoarseClean, vUv).rgb);
  vec3 noisy = toYcc(texture(uCoarseNoisy, vUv).rgb);
  result += (clean - noisy) * uChannels;
  fragColor = vec4(clamp(toRgb(result), 0.0, 1.0), fine.a);
}
