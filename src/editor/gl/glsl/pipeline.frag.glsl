#version 300 es
precision highp float;
// Pixel pipeline: exposure → highlights → shadows → whites → blacks → contrast → temp/tint → vibrance → saturation → colour grading → curves → sharpness/threshold.

in vec2 vUv;
out vec4 fragColor;


uniform sampler2D uImage;
// Tone-curve LUT: a 256×4 texture (one row per channel, master rgb + red/green/
// blue). The R8 texel at (input, channel) is that channel's output value.
uniform sampler2D uCurveLut;
uniform float uExposure;
uniform float uContrast;
uniform float uHighlights;
uniform float uShadows;
uniform float uWhites;
uniform float uBlacks;
uniform float uTemperature;
uniform float uTint;
uniform float uVibrance;
uniform float uSaturation;
uniform float uTemplate;
// Colour grading: one zone each, packed as (hue in degrees, saturation 0..100,
// luminance -100..100), plus the two shape controls of the zone split.
uniform vec3 uGradeShadow;
uniform vec3 uGradeMid;
uniform vec3 uGradeHigh;
uniform float uGradeBlending;
uniform float uGradeBalance;
// Colour mixer: one vec3 per hue-wedge channel, packed as (hue shift -100..100,
// saturation shift -100..100, luminance shift -100..100).
uniform vec3 uMixer[%%MIXER_COUNT%%];
// Details group: size of one texel in UV space (1/width, 1/height) so the
// unsharp mask can reach its 8 neighbours, plus the two Details sliders.
uniform vec2 uTexel;
uniform float uSharpness;
uniform float uThreshold;

const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

/** Rec.709 luma of the raw texture at a given UV (used by the 3x3 sharpen). */
float sampleLuma(vec2 uv) {
  return dot(texture(uImage, uv).rgb, LUMA);
}

/**
 * Maps one channel value through its tone-curve LUT row.
 *
 * The value is clamped to 0..1 and remapped to the texel centres of the 256-wide
 * LUT (so input 0 hits entry 0 and input 1 hits entry 255); LINEAR filtering then
 * interpolates smoothly between entries. row selects the channel (0 = master
 * rgb, 1/2/3 = red/green/blue); +0.5/4 lands on the row centre so no vertical
 * interpolation bleeds between channels. Identity curves make this a no-op.
 */
float applyCurve(float v, float row) {
  float u = clamp(v, 0.0, 1.0) * (255.0 / 256.0) + (0.5 / 256.0);
  return texture(uCurveLut, vec2(u, (row + 0.5) / 4.0)).r;
}
%%EXPOSURE%%
%%CONTRAST%%
%%WHITE_BALANCE%%
%%PRESENCE%%
%%GRADING%%
%%MIXER%%

/**
 * Classic templates: the radio at the top of the Color section.
 *
 * Pipeline-only — masks never carry a template.
 *
 * Contract (docs/color-tab-implementation.md §4):
 * - `mode` is the store's raw value: 0 = colour, 1 = black and white,
 *   2 = sepia. (The parameter is not named `template`: that word is reserved
 *   in GLSL ES 3.0.)
 * - 0 is an EXACT identity — the untouched photo must survive bit for bit.
 * - 1 replaces every pixel with its Rec.709 luma (the LUMA const above).
 * - 2 is a PARTIAL blend, not a replacement: the old implementation used the
 *   classic SVG/CSS sepia matrix at 75% strength (Lightroom's preset force).
 */
vec3 applyTemplate(vec3 rgb, float mode) {
  vec3 sepia;

  //we check 0.5, 1.5 because we are dealing with float and it is norrmally not a good idea to compare float in strict way
  //color
  if(mode < 0.5) {
    return rgb;
  }

  //b&w
  if(mode < 1.5) {
    return vec3(dot(rgb, LUMA));
  }

  //sepia
  if(mode < 2.5) {
    sepia.r = dot(rgb, vec3(0.393, 0.769, 0.189)); //standard W3C values for red, green and blue for sepia
    sepia.g = dot(rgb, vec3(0.349, 0.686, 0.168)); //same for green
    sepia.b = dot(rgb, vec3(0.272, 0.534, 0.131)); //same for blue

    //final_color = (original * 0.25) + (sepia * 0.75)
    return mix(rgb, sepia, 0.75);
  }

  // Unknown mode: stay close to the original rather than not returning a value,
  // which GLSL treats as a compile error.
  return rgb;
}

void main() {
  vec4 texel = texture(uImage, vUv);
  vec3 rgb = applyExposure(texel.rgb, uExposure);
  float hi = uHighlights / 100.0;
  float sh = uShadows / 100.0;
  float wh = uWhites / 100.0;
  float bl = uBlacks / 100.0;
  // Clamp luma before raising to a power so an over-exposed pixel (luma > 1)
  // can't push the tone offsets super-linearly past their intended strength.
  float luma = clamp(dot(rgb, LUMA), 0.0, 1.0);
  float dark = 1.0 - luma;
  // Zone masks: highlights/shadows use ^2 (broad ranges), whites/blacks use ^4
  // (concentrated on the extremes) so the four sliders act on distinct tones.
  rgb += hi * 0.25 * (luma * luma);
  rgb += sh * 0.25 * (dark * dark);
  rgb += wh * 0.25 * (luma * luma * luma * luma);
  rgb += bl * 0.25 * (dark * dark * dark * dark);
  rgb = applyContrast(rgb, uContrast);
  // Colour section, in order: white balance → presence → templates → grading
  // → mixer. Each block is an identity stub until reimplemented; the contract
  // of each lives with its definition above (docs §4).
  rgb = applyWhiteBalance(rgb, uTemperature, uTint);
  rgb = applyPresence(rgb, uVibrance, uSaturation);
  // Templates after the global saturation and before the grading wheels, so
  // they always act on the "clean" colour.
  rgb = applyTemplate(rgb, uTemplate);
  // Colour grading, after saturation and before the curves. After, because a
  // global saturation applied later would amplify the tint the wheels just laid
  // down; before, because the curve is the last global shaper of tone and moving
  // a point would otherwise redistribute which pixels each zone owns.
  rgb = applyGrading(rgb, uGradeShadow, uGradeMid, uGradeHigh, uGradeBlending, uGradeBalance);
  // Colour mixer, straight after the grading wheels and before the curves — the
  // same reasoning: it moves hue/saturation/luminance per channel, and the curve
  // stays the last global shaper of tone.
  rgb = applyMixer(rgb, uMixer);
  // Tone curves. Per-channel red/green/blue first, then the master rgb curve on
  // every channel (Photoshop's order). Identity LUTs leave rgb untouched.
  rgb.r = applyCurve(rgb.r, 1.0);
  rgb.g = applyCurve(rgb.g, 2.0);
  rgb.b = applyCurve(rgb.b, 3.0);
  rgb.r = applyCurve(rgb.r, 0.0);
  rgb.g = applyCurve(rgb.g, 0.0);
  rgb.b = applyCurve(rgb.b, 0.0);
  // Details (unsharp mask). SINGLE-PASS caveat: the 3x3 blur samples the RAW
  // texture, not the tone/colour result above, so the sharpen sees pre-graded
  // luma. Acceptable for a small fixed radius; the multi-pass FBO path will fix
  // it later. Sharpen on LUMA and add the same delta to RGB to avoid colour
  // fringes. amount = uSharpness (-5..5); negative amounts soften.
  float blurLuma = (
    sampleLuma(vUv + uTexel * vec2(-1.0, -1.0)) +
    sampleLuma(vUv + uTexel * vec2( 0.0, -1.0)) +
    sampleLuma(vUv + uTexel * vec2( 1.0, -1.0)) +
    sampleLuma(vUv + uTexel * vec2(-1.0,  0.0)) +
    sampleLuma(vUv                            ) +
    sampleLuma(vUv + uTexel * vec2( 1.0,  0.0)) +
    sampleLuma(vUv + uTexel * vec2(-1.0,  1.0)) +
    sampleLuma(vUv + uTexel * vec2( 0.0,  1.0)) +
    sampleLuma(vUv + uTexel * vec2( 1.0,  1.0))
  ) / 9.0;
  float detail = sampleLuma(vUv) - blurLuma;
  // Threshold = dead-band against noise: 0..100 maps to a 0..0.1 luma band;
  // details weaker than the band are ignored. smoothstep instead of a hard if
  // to avoid a visible edge in the effect itself. Negatives clamp to 0 (sharpen
  // everything). At 0, only the softest micro-detail (< the ramp) is spared.
  float thr = max(uThreshold, 0.0) / 1000.0;
  float mask = smoothstep(thr, thr + 0.02, abs(detail));
  rgb += uSharpness * detail * mask;
  fragColor = vec4(clamp(rgb, 0.0, 1.0), texel.a);
}
