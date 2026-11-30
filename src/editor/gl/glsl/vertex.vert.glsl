#version 300 es
// Full-screen quad; `uScale` letterboxes the image to preserve its aspect.
// Pin the location so a single shared VAO works for every program that uses
// this vertex shader (the pipeline pass and the copy/composite pass).
layout(location = 0) in vec2 aPos;
uniform vec2 uScale;
// Pan translation in clip space, applied after uScale. Only the composite pass
// sets it (view zoom/pan); it defaults to (0,0) elsewhere so those passes still
// fill their target exactly.
uniform vec2 uOffset;
// 1.0 when this pass samples an FBO texture, 0.0 when it samples the uploaded
// RAW. Rendering into an FBO stores it inverted vs a texture uploaded with
// UNPACK_FLIP_Y, so a pass reading an FBO flips V to cancel that inversion.
// Doing it per-pass keeps every pass correct regardless of how many there are.
uniform float uFlipV;
out vec2 vUv;

void main() {
  vUv = aPos * 0.5 + 0.5;
  vUv.y = mix(vUv.y, 1.0 - vUv.y, uFlipV);
  gl_Position = vec4(aPos * uScale + uOffset, 0.0, 1.0);
}
