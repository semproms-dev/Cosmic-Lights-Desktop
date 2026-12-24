import type { RenderAdjustments } from './gl/renderer'

/**
 * Valor neutro de cada uniform del shader. No todos son 0: el punto medio y el
 * vignette feather are both 50; initializing them to 0 draws a hard-edged vignette
 * that nobody asked for. The same applies to grain size and roughness — they are
 * la *forma* del grano, no su cantidad; quien lo apaga es `grain = 0`.
 */
const RENDER_DEFAULTS: RenderAdjustments = {
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
  // Grading: saturation is what darkens a zone, so the neighboring hue
  // does not matter while it is 0 — but it still has to be a finite number.
  gradeShadowHue: 0,
  gradeShadowSat: 0,
  gradeMidHue: 0,
  gradeMidSat: 0,
  gradeHighHue: 0,
  gradeHighSat: 0,
  // La luminancia de cada zona va aparte de la rueda y funciona con el tinte a
  // 0: this is how a zone is darkened without tinting it.
  gradeShadowLum: 0,
  gradeMidLum: 0,
  gradeHighLum: 0,
  // El difuminado es la *forma* del reparto entre zonas, no su cantidad: neutro
  // at 50, matching the vignette midpoint. At 0, the three zones transition
  // abruptly. There is no panel control for it yet, but the shader still expects it.
  gradeBlending: 50,
  gradeBalance: 0,
  sharpness: 0,
  threshold: 0,
  clarity: 0,
  dehaze: 0,
  texture: 0,
  colorNoise: 0,
  luminanceNoise: 0,
  // El detalle es la *forma* del filtro de luminancia, no su cantidad: quien lo
  // apaga es `luminanceNoise = 0`, no esto. Neutro en 0 porque el slider mezcla
  // back toward the ORIGINAL luminance, so 50 does not return half of
  // la textura: devuelve **la mitad del ruido**. Ver `adjustments.ts`.
  luminanceDetail: 0,
  vignette: 0,
  vignetteMidpoint: 50,
  vignetteFeather: 50,
  grain: 0,
  grainSize: 50,
  grainRoughness: 50,
  // Classic toning preset: 0 = none, 1 = B&W, 2 = Sepia. Like the wheels, it is not
  // un slider del store: el shader la espera igual y su neutro es 0.
  template: 0,
  // Color mixer: ocho canales × tres claves. Neutro en 0 para los tres — sin
  // a hue shift, saturation change, or luminance offset.
  mixRedHue: 0,
  mixRedSat: 0,
  mixRedLum: 0,
  mixOrangeHue: 0,
  mixOrangeSat: 0,
  mixOrangeLum: 0,
  mixYellowHue: 0,
  mixYellowSat: 0,
  mixYellowLum: 0,
  mixGreenHue: 0,
  mixGreenSat: 0,
  mixGreenLum: 0,
  mixCyanHue: 0,
  mixCyanSat: 0,
  mixCyanLum: 0,
  mixBlueHue: 0,
  mixBlueSat: 0,
  mixBlueLum: 0,
  mixPurpleHue: 0,
  mixPurpleSat: 0,
  mixPurpleLum: 0,
  mixMagentaHue: 0,
  mixMagentaSat: 0,
  mixMagentaLum: 0,
}

/**
 * Completa el mapa de sliders del store con los uniforms que el shader espera.
 *
 * A missing key would reach the shader as `NaN` and turn the frame black
 * without raising an error, so the raw store map is never passed
 * directly: every renderer (canvas, export, preset thumbnails)
 * goes through here.
 *
 * @param values - Valores actuales del store, posiblemente incompletos.
 */
export function toRenderAdjustments(values: Record<string, number>): RenderAdjustments {
  const result = { ...RENDER_DEFAULTS }
  for (const key of Object.keys(RENDER_DEFAULTS) as (keyof RenderAdjustments)[]) {
    const value = values[key]
    if (typeof value === 'number' && Number.isFinite(value)) result[key] = value
  }
  return result
}
