#version 300 es
/*
 * Brush stamp — vertex stage. Positions a unit quad as a disc of clip-space
 * half-size `uRadius` centred at `uCenter`, and passes the local -1..1 coords to
 * the fragment stage so it can shade a soft circle. Drawn repeatedly along a
 * stroke into the mask's alpha target.
 */
layout(location = 0) in vec2 aPos;
uniform vec2 uCenter;   // stamp centre in clip space (-1..1)
uniform vec2 uRadius;   // stamp half-size in clip space (rx, ry)
out vec2 vLocal;        // -1..1 within the stamp
void main() {
  vLocal = aPos;
  gl_Position = vec4(aPos * uRadius + uCenter, 0.0, 1.0);
}
