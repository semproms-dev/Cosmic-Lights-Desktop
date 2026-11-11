#version 300 es
precision highp float;
/*
 * Brush stamp — fragment stage. Shades a soft disc: full coverage inside
 * `uHardness`, ramping to 0 at the edge. The caller sets the blend state so
 * stamps either union into the mask (paint) or cut out of it (erase); the
 * shader only emits per-fragment coverage in every channel.
 */
in vec2 vLocal;
out vec4 fragColor;
uniform float uHardness;  // 0 (soft) .. 1 (hard)
void main() {
  float d = length(vLocal);          // 0 at centre → 1 at edge
  if (d > 1.0) { discard; }
  float a = 1.0 - smoothstep(uHardness, 1.0, d);
  fragColor = vec4(a, a, a, a);
}
