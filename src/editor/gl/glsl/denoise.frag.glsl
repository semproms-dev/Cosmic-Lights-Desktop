#version 300 es
precision highp float;
/*
 * Noise reduction — one 1D pass, run twice (H then V) like the Gaussian above.
 *
 * It runs BEFORE the pixel pipeline (see the pass order in `renderer.ts`), because
 * exposure and the shadow sliders amplify whatever noise reaches them, and clarity
 * and the sharpen amplify it again at the other end. Denoise-then-sharpen is also
 * the only order that works: sharpening first turns noise into "detail" that no
 * filter can tell from the real thing.
 *
 * Digital noise is really two problems, and this shader runs a different filter on
 * each half of the same decomposition:
 *
 * - **Chroma** (the coloured blotches of high-ISO shots): a wide Gaussian on the
 *   two colour channels with an edge guard. Nearly free, because the eye resolves
 *   colour far worse than brightness — a radius that would smear the picture to
 *   mush leaves no visible trace, while the blotches disappear.
 * - **Luminance** (the gritty monochrome speckle): a bilateral, whose range term
 *   is what tells noise from detail. Expensive to get right, and the half that can
 *   flatten a photo into plastic, which is what `uDetail` exists to undo.
 *
 * Both filters share ONE set of texture fetches. That is the reason they live in
 * a single shader instead of two chained passes: with both sliders up, fusing
 * them halves the sampling, and sampling is the scarce resource here.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;      // H pass: the image; V pass: the H pass's output
uniform sampler2D uOriginal;    // the untouched image, for uDetail
uniform vec2 uDirection;        // per-texel step along this pass's axis
uniform float uColorRadius;     // chroma blur radius in texels (0 = off)
uniform float uLumaRadius;      // luminance bilateral radius in texels (0 = off)
uniform float uEdgeSigma;       // chroma: luma difference that counts as an edge
uniform float uLumaSigmaRange;  // luminance: the bilateral's range sigma
uniform float uDetail;          // 0..1; luminance detail mixed back in
uniform float uFinal;           // 1 on the V pass, where uDetail is applied

%%YCC%%

// Hard cap on taps per side (compile-time loop bound), as in the Gaussian pass.
// 24 comfortably covers COLOR_NOISE_MAX_RADIUS (noise.ts).
const int MAX_TAPS = 24;

%%LUMA_SHAPE%%

void main() {
  vec4 texel = texture(uSource, vUv);
  vec3 centre = toYcc(texel.rgb);

  // Same sigma convention as BLUR_FRAGMENT_SHADER: decayed to ~1% at the radius.
  float maxRadius = max(uColorRadius, uLumaRadius);
  float sigmaC = max(uColorRadius / 3.0, 1e-4);
  float sigmaL = max(uLumaRadius / 3.0, 1e-4);
  float twoSigmaC2 = 2.0 * sigmaC * sigmaC;
  float twoSigmaL2 = 2.0 * sigmaL * sigmaL;

  // How noisy THIS pixel's brightness is, relative to the frame's average. Both
  // range terms below ask "is this neighbour within the noise?", and the answer
  // depends on where in the tone scale the question is asked: after the decoder's
  // gamma, a shadow's noise is several times a highlight's (see noiseEstimate).
  //
  // Evaluated ONCE, from the centre pixel, and deliberately not per tap. A filter
  // whose weights depended on each neighbour's own sigma would stop being
  // symmetric — bright neighbours would count a dark pixel more than the reverse
  // — and an asymmetric weight is how an edge-preserving filter starts dragging
  // edges toward the brighter side.
  float shape = shapeAt(centre.x);
  float edgeSigma = max(uEdgeSigma * shape, 1e-4);
  float rangeSigma = max(uLumaSigmaRange * shape, 1e-4);
  float twoSigmaE2 = 2.0 * edgeSigma * edgeSigma;
  float twoSigmaR2 = 2.0 * rangeSigma * rangeSigma;

  vec2 chromaSum = vec2(0.0);
  float chromaWeight = 0.0;
  float lumaSum = 0.0;
  float lumaWeight = 0.0;

  for (int i = -MAX_TAPS; i <= MAX_TAPS; i++) {
    float fi = float(i);
    if (abs(fi) > maxRadius) { continue; }
    // ONE fetch, TWO filters: this is why they are fused into one shader.
    vec3 s = toYcc(texture(uSource, vUv + uDirection * fi).rgb);
    float dy = s.x - centre.x;

    if (abs(fi) <= uColorRadius) {
      // Edge guard: a neighbour on the far side of a luma edge is a different
      // subject, and averaging its colour in is what bleeds red past a lip or a
      // sign. Weighing by luma difference keeps the blur inside one surface.
      // uEdgeSigma is deliberately loose — see CHROMA_EDGE_SIGMA in noise.ts.
      float w = exp(-(fi * fi) / twoSigmaC2) * exp(-(dy * dy) / twoSigmaE2);
      chromaSum += s.yz * w;
      chromaWeight += w;
    }

    if (abs(fi) <= uLumaRadius) {
      // Bilateral: spatial term × RANGE term. The range term is the whole idea —
      // inside a flat area neighbours differ only by the noise, so they all count
      // and the average cancels it; across an edge the difference is large, the
      // weight collapses and the filter refuses to average over it. That is what
      // separates a denoiser from a blur.
      float w = exp(-(fi * fi) / twoSigmaL2) * exp(-(dy * dy) / twoSigmaR2);
      lumaSum += s.x * w;
      lumaWeight += w;
    }
  }

  // The centre tap has fi = 0 and dy = 0, so its weight is exactly 1 in both
  // filters: neither denominator can be 0, and neither divide needs a guard.
  vec3 result = centre;
  if (uColorRadius > 0.0) { result.yz = chromaSum / chromaWeight; }
  if (uLumaRadius > 0.0) { result.x = lumaSum / lumaWeight; }

  // Detail recovery. Any denoiser takes real detail with it; rather than filter
  // more weakly (which leaves the noise), filter fully and give a fraction of the
  // original luminance back. This is what keeps skin and fabric from going
  // plastic, and it costs a single extra fetch.
  //
  // Applied only on the final pass and against the ORIGINAL image, not against
  // uSource, which on that pass is already filtered in the horizontal direction.
  // Both textures share a coordinate mapping — pass 0 is orientation-preserving
  // (see chromaDenoise1D in renderer.ts) — so the same vUv reads both correctly.
  if (uFinal > 0.5 && uDetail > 0.0 && uLumaRadius > 0.0) {
    float originalLuma = dot(texture(uOriginal, vUv).rgb, LUMA);
    result.x = mix(result.x, originalLuma, uDetail);
  }

  fragColor = vec4(clamp(toRgb(result), 0.0, 1.0), texel.a);
}
