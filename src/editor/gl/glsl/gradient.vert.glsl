#version 300 es
/*
 * Linear-gradient rasteriser — vertex stage. A bare full-screen quad with no
 * uniforms: `vUv` runs 0..1 with `vUv.y = 0` at the image top, matching the
 * brush stamp's stored orientation (`renderer.ts` stamps `py/H`), so a rasterised
 * ramp lines up with everything else the pipeline draws. Own shader rather than
 * reusing `VERTEX_SHADER` so there is no `uScale`/`uOffset`/`uFlipV` to remember
 * to set on this program.
 */
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;            // vUv.y = 0 → image top
  gl_Position = vec4(aPos, 0.0, 1.0);
}
