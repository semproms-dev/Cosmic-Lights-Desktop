#version 300 es
precision highp float;
/*
 * Linear-gradient rasteriser — fragment stage. Writes a weight that is 1 on the
 * line through `uP1` (perpendicular to P1→P2), 0 on the line through `uP2`, and
 * ramps linearly between — Lightroom's three-line model.
 *
 * The projection runs in image PIXELS, not normalised UV: in UV the aspect ratio
 * warps the metric, so the iso-lines would not come out perpendicular to the
 * dragged line on any non-square photo. Hence `uImageSize`.
 */
in vec2 vUv;
out vec4 fragColor;
uniform vec2 uP1;         // image px — full-effect line (w = 1)
uniform vec2 uP2;         // image px — zero-effect line (w = 0)
uniform vec2 uImageSize;  // (W, H) in px
void main() {
  vec2 p = vUv * uImageSize;         // to PIXELS before anything else
  vec2 d = uP2 - uP1;
  float dd = dot(d, d);
  // p1 == p2 (a click with no drag) → no direction: empty mask, not NaN.
  float t = dd > 0.0 ? clamp(dot(p - uP1, d) / dd, 0.0, 1.0) : 1.0;
  float w = 1.0 - t;
  fragColor = vec4(w, w, w, w);      // the mask shader reads .r
}
