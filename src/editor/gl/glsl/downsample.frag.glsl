#version 300 es
precision highp float;
/*
 * Quarter-size downsample, one step of the chroma pyramid.
 *
 * Exactly a 4×4 box average, in four fetches rather than sixteen: with LINEAR
 * filtering, sampling *between* two texel centres returns their mean for free,
 * so one tap placed at the centre of each 2×2 quadrant is already the average of
 * four texels. That is the difference between a downsample that costs 4 taps and
 * one that costs 16, repeated over every level.
 *
 * A box and not a Gaussian: the pyramid's merge subtracts this level from the
 * one above, and the subtraction only cancels cleanly if both sides went through
 * the *same* low-pass. A box is the cheapest filter for which that holds.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSource;
uniform vec2 uSourceTexel;  // 1 / source size, in UV

void main() {
  vec2 o = uSourceTexel;
  fragColor = 0.25 * (
      texture(uSource, vUv + vec2(-o.x, -o.y))
    + texture(uSource, vUv + vec2( o.x, -o.y))
    + texture(uSource, vUv + vec2(-o.x,  o.y))
    + texture(uSource, vUv + vec2( o.x,  o.y))
  );
}
