#version 300 es
precision highp float;
/*
 * Composite pass (final blit to the canvas): combines the developed image with
 * its large blur to apply the local-contrast effects that all need that blur —
 * clarity, dehaze and texture (see `applyLocalContrast` below). The letterbox
 * lives in the shared vertex shader's `uScale`. Every slider is the identity at
 * 0, and the effect maths itself is a stub carrying its contract for a manual
 * reimplementation.
 *
 * - Clarity: large-radius unsharp mask on luma, biased to the midtones.
 * - Texture: the same USM with a small-radius blur, so it lifts fine detail
 *   (skin, fabric) instead of mid-sized structures.
 * - Dehaze (option B, pragmatic): haze = lifted blacks + flat contrast + low
 *   saturation + cool tint, so removing it lowers the black point, adds local
 *   contrast, restores saturation and warms the tint (all scaled by `d`, and
 *   reversed for negative dehaze = adding haze).
 * - Vignette: post-crop shading of the frame's edges. It rides here (and not in
 *   FRAGMENT_SHADER) because this is the only pass that knows `vUv`, the
 *   displayed frame — which is what makes it post-crop at no cost.
 * - Grain: film grain, for the same reason and one more (see the block below):
 *   its cell size is a fraction of the FRAME, so `vUv` is the coordinate it
 *   needs.
 */

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uDeveloped;   // the sharp, graded image
uniform sampler2D uBlur;        // its large-radius blur
uniform sampler2D uBlurSmall;   // its small-radius blur (for texture)
uniform float uClarity;         // -5..5
uniform float uHighlightClipping; // preview-only clipped-channel warning
uniform float uShadowClipping; // preview-only black clipping warning
uniform float uDehaze;          // -5..5
uniform float uTexture;         // -5..5
uniform mat2 uUvMatrix;         // crop size + 90° turns + flips, about the centre
uniform vec2 uUvCenter;         // UV of the crop centre (0.5,0.5 = no crop)
uniform mat3 uGeometry;         // perspective + scale + offset, in frame space
uniform float uLensK1;          // radial lens coefficient (0 = off)
uniform vec2 uLensScale;        // aspect correction for the lens radius
uniform sampler2D uOverlayMask; // active mask alpha, for the editing overlay
uniform float uOverlay;         // 1 → tint the masked area red so it's visible
uniform float uOverlayInvert;   // 1 → invert the overlay alpha (mask affects outside)
uniform float uVignette;        // -100..100; negative darkens (Lightroom's sign)
uniform float uVignetteMid;     // 0..100; where the falloff starts
uniform float uVignetteFeather; // 0..100; how soft the transition is
uniform float uFrameAspect;     // width/height of the DISPLAYED frame
uniform vec3 uBackdrop;         // colour behind the frame where a free angle uncovers canvas
uniform sampler2D uAmountMap;   // per-pixel texture amount (see AMOUNT_MAP_FRAGMENT_SHADER)
uniform float uUseAmountMap;    // 1 → read texture's amount per pixel instead of uTexture
uniform float uAmountRange;     // the amount map's full scale, so decoding matches encoding
uniform float uGrain;           // 0..100; film-grain amount (0 = off)
uniform float uGrainSize;       // 0..100; grain cell size (0 = fine, 100 = chunky)
uniform float uGrainRoughness;  // 0..100; how clumped/irregular the grain is

//The luma (Y′) is the weighted sum of R′G′B′ REC. 709
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

/**
 * Deterministic hash of a lattice point → 0..1 (Hoskins' hash12). Deterministic
 * is the point: the grain must be *frozen* to the frame, or it would crawl on
 * every re-render and the export would not match what was on screen.
 */
float hash21(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

/**
 * Value noise: a hash per lattice cell, smoothly interpolated. Smooth (not raw
 * white noise) so that shrinking the frame — the fit-to-window preview, a preset
 * thumbnail — averages the grain down instead of aliasing it into a crawling
 * checkerboard.
 */
float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);   // smoothstep ease, so cells meet with no seam
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * sRGB → linear light, the IEC 61966-2-1 transfer function: the exact curve the
 * developed image is encoded with, not the 2.2 approximation exposure.glsl uses.
 * Dehaze needs the real one because it lifts the black point (a subtraction),
 * and a subtraction on gamma-encoded values is not a subtraction on light: the
 * piecewise toe below is what keeps a black lift reading as a black lift.
 * `step` picks the branch without a branch — a mix of the two formulas is wrong
 * here because the two pieces meet at a shared value but not a shared slope.
 */
vec3 srgbToLinear(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

/** linear light → sRGB, the inverse of `srgbToLinear`. Negatives (a dehaze black
 *  point can push a channel below zero) clamp to zero first, so `pow` never sees
 *  a negative base and the result stays in the encode's valid domain. */
vec3 linearToSrgb(vec3 c) {
  c = max(c, 0.0);
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}

// Full-strength (|dehaze| = 5) size of each of the four corrections, tuned so
// no single one dominates. Dehaze lives in LINEAR light (see the call site), so
// these are light-domain magnitudes, not slider units.
const float DEHAZE_BLACK = 0.01;    // black point lifted by haze, removed here
const float DEHAZE_CONTRAST = 0.2;  // local contrast haze flattened, restored
const float DEHAZE_SATURATION = 0.2; // saturation haze washed out, restored
const float DEHAZE_WARM = 0.04;     // cool tint haze added, warmed back

/**
 * Dehaze (option B, pragmatic): the four symptoms of atmospheric haze fixed in
 * one shot, all in linear light. `amount` is the slider already normalised to
 * -1..1 (dehaze / 5), so POSITIVE removes haze and NEGATIVE adds it — every term
 * is signed by `amount`, and at 0 each is the identity, so an untouched photo
 * passes through bit for bit.
 *
 * - `colorLin` is the pixel, `blurLin` its large-radius blur, both linear. The
 *   blur is only needed for the local-contrast term: a haze-free image has
 *   crisp local detail, a hazy one is flat, so the pixel-minus-blur difference
 *   is exactly the contrast the haze ate.
 * - Order matters: local contrast is added BEFORE the black point, so the detail
 *   that survives is the detail the photo actually has, not the offset black
 *   point amplified. Saturation and the warm tint come last, once the tone is
 *   settled, so neither fights the black point for the same channels.
 */
vec3 applyDehaze(vec3 colorLin, vec3 blurLin, float amount) {
  // 1. Local contrast: add back the pixel's difference from its neighbourhood.
  vec3 c = colorLin + amount * DEHAZE_CONTRAST * (colorLin - blurLin);

  // 2. Black point: haze lifts blacks, so a positive amount subtracts a black
  //    level and rescales, pinning the new floor back to 0. A negative amount
  //    makes `black` negative and does the reverse — lifting the floor, i.e.
  //    adding haze. The /(1 - black) keeps the white point anchored at 1.
  float black = amount * DEHAZE_BLACK;
  c = (c - black) / (1.0 - black);

  // 3. Saturation: pull each channel away from (or toward) its luma. Luma comes
  //    from the current colour, and the mix preserves it exactly.
  float luma = dot(c, LUMA);
  c = mix(vec3(luma), c, 1.0 + amount * DEHAZE_SATURATION);

  // 4. Tint: warm the scene by pushing red up and blue down (the reverse for
  //    negative dehaze). Green is the hinge, so overall brightness barely moves.
  c *= vec3(1.0 + amount * DEHAZE_WARM, 1.0, 1.0 - amount * DEHAZE_WARM);

  return c;
}

/**
 * Signed slider response: the panel's -5..5 → a -1..1 strength with diminishing
 * returns. A plain linear map spent all of the usable range in the first fifth
 * of the travel and left the rest to blow the image out; this curve is tangent
 * to that line at 0 — so the first steps feel exactly as before — and flattens
 * toward the ends, where the last units add polish instead of damage. It is odd
 * (a negative slider mirrors a positive one) and monotonic (a slider never dips
 * on its way out). The `0.3` sets how much the top is compressed — the peak
 * factor is 1 - 0.3 = 0.7 — while the effect's own coefficient still carries the
 * rest of the magnitude. Lower the `0.3` for a stronger top, raise it to tame it.
 */
float sliderResponse(float s) {
  float t = clamp(s / 5.0, -1.0, 1.0);
  return t * (1.0 - 0.3 * abs(t));
}

/**
 * Local contrast (clarity + texture) and dehaze, applied to the developed colour.
 *
 * Contract (the reference implementation this stub replaced is in git history,
 * `git show HEAD:src/editor/gl/glsl/clarity.frag.glsl`):
 * - `clarity`, `dehaze` and `textureAmount` are the panel sliders (-5..5); each
 *   is an EXACT identity at 0, so the untouched photo survives bit for bit.
 * - Clarity and dehaze ride the LARGE blur (uBlur) — mid-sized structure;
 *   texture rides the SMALL blur (uBlurSmall) — fine detail. Sample both at
 *   `uv`, the same coordinate the base colour was read from.
 * - `textureAmount` arrives ALREADY RESOLVED: the per-pixel amount map (a mask's
 *   own amount plus the global slider) is folded in by the caller, so this
 *   function only ever sees a plain -5..5 number and needs to know nothing about
 *   masks.
 * - Local contrast is a luma-domain unsharp mask (rescale rgb by newLuma/oldLuma
 *   so the hue survives), biased toward the midtones — 0 at black and white, 1
 *   at mid grey.
 * - Dehaze lowers the black point, adds local contrast, restores saturation and
 *   warms the tint; a negative dehaze adds haze instead (each term reversed).
 * - TODO: reimplement. Identity stub, so the app runs without the colour maths.
 */
vec3 applyLocalContrast(vec3 rgb, vec2 uv, float clarity, float dehaze, float textureAmount) {
  if(dehaze == 0.0 && clarity == 0.0 && textureAmount == 0.0)
    return rgb;

    //CLARITY + TEXTURE
    float L = dot(rgb, LUMA); //How briliant is this RGB pixel?
    float B = dot(texture(uBlur, uv).rgb, LUMA);
    float Bs = dot(texture(uBlurSmall, uv).rgb, LUMA);

    float D = L - B;
    float Ds = L - Bs;

    float w = clamp(1.0 - pow(2.0 * L - 1.0, 1.0), 0.0, 1.0);

    float clarityAmt = sliderResponse(clarity) * 0.2;
    // Texture rides the SMALL blur, so its detail signal (L - Bs) is much
    // smaller than clarity's (L - B): the same coefficient would look weaker.
    // The larger factor here is what puts the two on equal footing.
    float textureAmt = sliderResponse(textureAmount) * 0.4;

    float Lp = L + w * (clarityAmt * D + textureAmt * Ds);

    rgb *= Lp / max(L, 1e-4);

    if (dehaze == 0.0)
      return clamp(rgb, 0.0, 1.0);

    //DEHAZE (linear light)
    float amount = sliderResponse(dehaze);

    vec3 colorLin = srgbToLinear(rgb);                    // Una sola vez
    vec3 blurLin = srgbToLinear(texture(uBlur, uv).rgb);  // Textura difuminada a lineal

    vec3 resultLin = applyDehaze(colorLin, blurLin, amount);
    return clamp(linearToSrgb(resultLin), 0.0, 1.0);


  return rgb;
}

void main() {
  // ── The whole geometric remap, in one place and ONE sample. ──
  // Chaining "keystone → turn → crop → lens" through separate passes would cost
  // a bilinear interpolation each, blurring the photo three times over; and
  // because every other texture below (uBlur, uAmountMap, uOverlayMask) is read
  // with this same uv, resolving it here is also what makes the masks deform
  // along with the image for free.
  //
  // 1. Geometry, in frame space. mat3 rather than mat2 because a keystone is a
  //    homography: it only becomes a straight-line map after the divide by w.
  //    With the identity matrix h.z is exactly 1.0, so this is a no-op.
  vec3 h = uGeometry * vec3(vUv - 0.5, 1.0);
  vec2 frame = h.xy / h.z;
  // 2. Non-destructive crop + orientation: remap the quad onto the selected
  //    region, turned/mirrored about its centre. Built on the CPU by
  //    uvTransform() (editor/rotation.ts); identity (mat2(1.0), centre 0.5)
  //    means uv == vUv.
  vec2 uv = uUvCenter + uUvMatrix * frame;
  // 3. The lens, last of all: its centre is the SOURCE image's centre, so it
  //    must not be dragged around by the crop or the turn. Branch on the
  //    uniform (uniform control flow, so no divergence) to keep an untouched
  //    photo bit-for-bit identical instead of paying a 0.5 + (uv - 0.5) round
  //    trip on every pixel.
  if (uLensK1 != 0.0) {
    vec2 d = uv - 0.5;
    vec2 q = d * uLensScale;   // circle in q == circle on the sensor
    uv = 0.5 + d * (1.0 + uLensK1 * dot(q, q));
  }
  // A free angle can push the sample outside the image: the letterbox is sized
  // to the rotated bounding box, so the corners of the quad leave [0,1]². Paint
  // them with the backdrop — and return it untouched, before grading/vignette/
  // grain, so the colour behind the frame is exactly the uniform and never gets
  // tinted by the image's edge. Inclusive bounds: uv == 0/1 exactly is the frame
  // edge texel, and treating it as backdrop would eat the four corners of every
  // unrotated photo.
  bool inFrame = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
  vec4 base = inFrame ? texture(uDeveloped, uv) : vec4(uBackdrop, 1.0);
  if (!inFrame) {
    fragColor = base;
    return;
  }
  vec3 rgb = base.rgb;
  // Texture's amount is per-pixel whenever a mask carries one: the map holds the
  // global slider plus each mask's own, split by sign across .r/.g (see
  // AMOUNT_MAP_FRAGMENT_SHADER). With no such mask the map is not even built and
  // this falls back to the plain uniform, so the common path is unchanged. This
  // is wiring, not effect maths: `applyLocalContrast` only ever sees a plain
  // -5..5 number.
  float textureSlider = uUseAmountMap > 0.5
    ? (texture(uAmountMap, uv).r - texture(uAmountMap, uv).g) * uAmountRange
    : uTexture;
  rgb = applyLocalContrast(rgb, uv, uClarity, uDehaze, textureSlider);

  vec3 outRgb = clamp(rgb, 0.0, 1.0);

  // Post-crop vignette. Computed on vUv (the displayed frame), never on uv (the
  // uncropped image), so the oval recentres on the crop and turns with the 90°
  // rotations for free. Applied after clarity/dehaze — it shades already graded
  // light — and on the clamped colour, so the "screen" branch can't invert.
  vec2 vAxis = vec2(max(uFrameAspect, 1.0), max(1.0 / uFrameAspect, 1.0));
  // Aspect-corrected distance to the centre: 0 at the centre, 1 at the corner.
  // length(), not max(abs()), or the falloff would be a rectangle.
  float r = length((vUv - 0.5) * vAxis) / length(vec2(0.5) * vAxis);
  float mid = uVignetteMid / 100.0;                   // where the falloff starts
  float soft = max(uVignetteFeather / 100.0, 1e-3);   // 0 → hard edge
  float v = smoothstep(mid, mid + soft * (1.0 - mid), r);
  float vAmount = uVignette / 100.0;                  // -1..1
  // Negative multiplies (darkens), positive screens (lightens) — screening keeps
  // a bright sky from flattening to pure white as a multiply > 1 would.
  outRgb = vAmount < 0.0
    ? outRgb * (1.0 + vAmount * v)
    : outRgb + (1.0 - outRgb) * (vAmount * v);

  // Film grain. Applied last (after the vignette, as in Lightroom's Effects
  // panel): the grain sits on the print, so the shaded corners keep theirs.
  //
  // THE DECISION THAT DEFINES IT: the cell size is a fraction of the FRAME, not
  // a count of image pixels and not a count of canvas pixels. Grain is a
  // property of the negative's area, so this is what makes one recipe look the
  // same on a 12 MP and a 45 MP file, and the export look like the preview.
  // Anchoring to canvas pixels instead would let the grain slide over the image
  // while panning; anchoring to image pixels would make it invisible in a
  // fit-to-window preview and only show up in the JPG.
  if (uGrain > 0.0) {
    // Cells across the frame's width, log-mapped so the slider feels even:
    // 1500 (fine) → 150 (chunky). Dividing the vertical count by the frame
    // aspect keeps the cells square on any crop or quarter turn.
    float cells = 1500.0 * pow(0.1, uGrainSize / 100.0);
    vec2 gp = vUv * vec2(cells, cells / max(uFrameAspect, 1e-4));
    float n = valueNoise(gp);
    // Roughness = clumping: a much coarser second octave modulates the fine
    // one's amplitude, so the density wanders instead of reading as even sand.
    // The modulator averages exactly 1 (clump averages 0.5 → 0.3 + 0.7), so
    // roughness changes the grain's *character* and not how loud it is. An
    // off-centre modulator makes the roughness slider double as a second amount
    // slider, which is what made the film presets read as too grainy.
    float clump = valueNoise(gp * 0.15 + 17.3);
    float rough = uGrainRoughness / 100.0;
    float g = (n - 0.5) * 2.0 * mix(1.0, 0.3 + 1.4 * clump, rough);
    // Grain lives in the midtones: none in clipped white, little in pure black.
    // Cubic, so the falloff only bites near the extremes.
    float gLuma = dot(outRgb, LUMA);
    float gWeight = 1.0 - pow(abs(2.0 * gLuma - 1.0), 3.0);
    // Monochrome — the same delta in all three channels. Per-channel noise
    // reads as digital colour noise, not as film.
    //
    // 0.085 = the peak luma swing at grain 100. THIS is the one knob for "the
    // whole feature is too strong / too weak": it rescales every slider value
    // and every preset at once, so calibrate here before touching any recipe.
    outRgb = clamp(outRgb + g * (uGrain / 100.0) * 0.085 * gWeight, 0.0, 1.0);
  }

  // Detect before diagnostic overlays: a channel that rounds to 255 in the
  // displayed 8-bit image is clipped. Letterbox pixels returned earlier.
  float highlightPeak = max(outRgb.r, max(outRgb.g, outRgb.b));
  float clippingThreshold = 254.5 / 255.0;
  bool clippedHighlight = highlightPeak >= clippingThreshold;
  // Warn on very dark shadows as well as pure black: all display-encoded RGB
  // channels at or below 16/255 (about 6%). This is a preview warning threshold,
  // not a claim that the source has irreversibly lost detail.
  const float SHADOW_WARNING_THRESHOLD = 16.0 / 255.0;
  bool clippedShadow = highlightPeak <= SHADOW_WARNING_THRESHOLD;

  // Mask-editing overlay: tint the painted area red so the user sees the mask
  // regardless of its adjustments. Off (uOverlay = 0) during normal viewing.
  float rawAlpha = texture(uOverlayMask, uv).r;
  float mo = (uOverlayInvert > 0.5 ? 1.0 - rawAlpha : rawAlpha) * uOverlay;
  outRgb = mix(outRgb, vec3(0.95, 0.15, 0.15), mo * 0.5);
  if (uHighlightClipping > 0.5 && clippedHighlight) {
    outRgb = vec3(1.0, 0.0, 0.0);
  }
  if (uShadowClipping > 0.5 && clippedShadow) {
    outRgb = vec3(0.0, 0.0, 1.0);
  }
  fragColor = vec4(outRgb, base.a);
}
