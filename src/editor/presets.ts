import { buildDefaultCurves } from './curves'
import type { ChannelId, Curves } from './curves'

/**
 * Familia de un preset: la carpeta del panel en la que cae. Es una clave i18n
 * bajo `presets.kind`, no un nombre visible — la carpeta se traduce, el preset
 * que hay dentro no.
 *
 * Cada una responde a una pregunta distinta: `style` es el acabado general,
 * `color` for dominant color, `bw` for monochrome conversion, `lights` for the balance of
 * highlights and shadows (without changing color), and `movies` for emulating a
 * specific film. A preset belongs in `movies` only if it reproduces an identifiable title;
 * if the look is generic, it belongs in `style`. `user` is not a built-in look; it is the
 * carpeta donde viven las recetas guardadas por el usuario.
 */
export type PresetKind = 'style' | 'color' | 'bw' | 'lights' | 'movies' | 'user'

/**
 * Order in which folders are rendered. Fixed and explicit: the catalog order
 * would put the first preset’s family at the top, and reordering
 * a preset would move entire folders unintentionally. The user folder goes
 * last so it does not displace the built-in folders.
 */
export const PRESET_KINDS: PresetKind[] = ['style', 'color', 'bw', 'lights', 'movies', 'user']

/**
 * Una receta de revelado guardada.
 *
 * Solo lista los ajustes que *toca*: al aplicarla, el resto de sliders vuelve a
 * su valor por defecto, de modo que el resultado no depende de lo que hubiera
 * antes — que es justo lo que promete la miniatura del panel.
 */
export interface Preset {
  /** Identidad estable; es la clave de la miniatura y del resaltado del panel. */
  id: string
  /** Displayed name. Built-in presets have proper names and are **not** translated. */
  name: string
  /** Built-in folder, or `user` for a preset saved by the user. */
  kind: PresetKind
  /** Los sliders que redefine, indexados por `SliderOption.key`. */
  adjustments: Record<string, number>
  /** Canales de curva que redefine; los no listados quedan en la identidad. */
  curves?: Partial<Curves>
}

/**
 * Curva en S suave: sube el contraste sin tocar el slider de contraste, que
 * pivots around 0.5 and rolls off the highlights before reaching this point.
 */
const S_CURVE = [
  { x: 0, y: 0 },
  { x: 64, y: 52 },
  { x: 192, y: 205 },
  { x: 255, y: 255 },
]

/** Built-in catalog. Stable reference: the thumbnail hook depends on it. */
export const BUILTIN_PRESETS: Preset[] = [
  {
    id: 'cinematic',
    name: 'Cinematic',
    kind: 'style',
    adjustments: {
      contrast: 18,
      highlights: -30,
      shadows: 22,
      blacks: -12,
      temperature: -8,
      saturation: -6,
      vignette: -18,
    },
    curves: { rgb: S_CURVE },
  },
  {
    id: 'teal-orange',
    name: 'Urban Teal & Orange',
    kind: 'color',
    adjustments: {
      temperature: 14,
      tint: -6,
      vibrance: 24,
      saturation: -8,
      contrast: 12,
      shadows: 15,
    },
    // Shadows toward blue and highlights toward amber: classic split toning,
    // implemented with the blue channel curve because color wheels are not available yet.
    curves: {
      blue: [
        { x: 0, y: 18 },
        { x: 128, y: 124 },
        { x: 255, y: 240 },
      ],
    },
  },
  {
    id: 'black-white',
    name: 'Black & White',
    kind: 'bw',
    // Clean conversion: remove color and nothing else. This is the neutral starting point for
    // manual editing, not a look — that is what `dramatic-bw` is for.
    adjustments: { saturation: -100 },
  },
  {
    id: 'dramatic-bw',
    name: 'Dramatic B&W',
    kind: 'bw',
    adjustments: {
      saturation: -100,
      contrast: 32,
      clarity: 1.4,
      blacks: -22,
      whites: 14,
      vignette: -28,
    },
    curves: { rgb: S_CURVE },
  },
  {
    id: 'vintage-film',
    name: 'Vintage Film',
    kind: 'style',
    adjustments: {
      contrast: -10,
      blacks: 18,
      whites: -8,
      temperature: 10,
      vibrance: -12,
      texture: -0.6,
    },
    // Negros levantados y blancos rebajados: el rango comprimido del papel.
    curves: {
      rgb: [
        { x: 0, y: 22 },
        { x: 128, y: 132 },
        { x: 255, y: 238 },
      ],
    },
  },
  {
    id: 'obsession',
    name: 'Obsession',
    kind: 'movies',
    // Interpretation of Taylor Clemons’ work: extreme underexposure,
    // sombras opresivas *con* detalle (nada de negros embarrados) y una
    // with a dirty brown cast — warm in hue, green in tint — which is
    // lo que separa esto de un simple fotograma oscuro.
    adjustments: {
      exposure: -0.6,
      contrast: 14,
      highlights: -22,
      shadows: -26,
      whites: -14,
      blacks: -18,
      temperature: 12,
      // Toward green, not magenta: warmth alone gives amber, and
      // amber mixed with green creates the sickly brown in the reference.
      tint: -8,
      vibrance: -16,
      // Restrained, not washed out: reds still need to read clearly.
      saturation: -18,
      clarity: 0.8,
      texture: 0.3,
      dehaze: 0.6,
      vignette: -28,
      vignetteMidpoint: 45,
      vignetteFeather: 60,
      // The strongest grain of the three: underexposing and pushing development is
      // exactly what makes negative grain larger and clumpier, so
      // here the texture is not decoration — it is a consequence of the exposure
      // que define el look.
      grain: 38,
      grainSize: 50,
      grainRoughness: 65,
    },
    curves: {
      // Pie hundido y hombro rebajado: nada llega a blanco, pero el pie no se
      // crushes it to zero — the production’s exposure discipline was
      // specifically intended to preserve information in the shadows.
      rgb: [
        { x: 0, y: 0 },
        { x: 48, y: 32 },
        { x: 160, y: 158 },
        { x: 255, y: 236 },
      ],
      // Blue lifted at the toe and lowered at the top: cool shadows beneath warm
      // highlights, which keeps the brown from taking over the entire frame.
      blue: [
        { x: 0, y: 14 },
        { x: 128, y: 116 },
        { x: 255, y: 230 },
      ],
    },
  },
  {
    id: 'interstellar-dust',
    name: 'Interstellar — Dust Bowl',
    kind: 'movies',
    // The earthly half of Hoytema’s diptych: ochre, muted greens, and a veil
    // of suspended dust, on Kodak negative — hence the contrast
    // contenido y el pie levantado, nada de negros duros.
    adjustments: {
      exposure: 0.1,
      contrast: -6,
      highlights: -14,
      shadows: 12,
      whites: -8,
      blacks: 10,
      temperature: 14,
      // Toward green: the film’s corn is khaki, not emerald.
      tint: -6,
      vibrance: -6,
      saturation: -12,
      // El polvo se lleva por delante el microcontraste y vela las luces.
      clarity: -0.3,
      texture: 0.2,
      dehaze: -0.4,
      vignette: -10,
      vignetteMidpoint: 55,
      vignetteFeather: 70,
      // Medium grain: the earthly half was shot on anamorphic 35 mm, a negative
      // much smaller than the one used for the other half, and with dust
      // encima. Irregularidad moderada, que el grano se vea sin competir con
      // el velo.
      grain: 24,
      grainSize: 40,
      grainRoughness: 45,
    },
    curves: {
      rgb: [
        { x: 0, y: 14 },
        { x: 64, y: 66 },
        { x: 192, y: 196 },
        { x: 255, y: 246 },
      ],
      blue: [
        { x: 0, y: 8 },
        { x: 128, y: 120 },
        { x: 255, y: 238 },
      ],
    },
  },
  {
    id: 'interstellar-void',
    name: 'Interstellar — Void',
    kind: 'movies',
    // The space half: cold, almost monochrome, with true blacks. It is the
    // exact opposite of the previous preset — the same production, the opposite choice.
    adjustments: {
      exposure: -0.25,
      contrast: 22,
      highlights: -10,
      shadows: -20,
      whites: 6,
      blacks: -24,
      temperature: -18,
      tint: 2,
      vibrance: -10,
      // Very low, but not zero: the little color that remains is the amber in the
      // paneles de instrumentos, y eso es justo lo que hace la imagen.
      saturation: -30,
      clarity: 0.5,
      texture: 0.2,
      dehaze: 0.4,
      vignette: -20,
      vignetteMidpoint: 50,
      vignetteFeather: 65,
      // Low and fine, the opposite of its counterpart: the space scenes use IMAX 65 mm, and a
      // negative that large shows almost no grain. Letting the two halves of the
      // diptych differ in texture as well as color is
      // part of the emulation.
      grain: 14,
      grainSize: 22,
      grainRoughness: 35,
    },
    curves: {
      rgb: [
        { x: 0, y: 0 },
        { x: 64, y: 52 },
        { x: 192, y: 206 },
        { x: 255, y: 255 },
      ],
      blue: [
        { x: 0, y: 10 },
        { x: 128, y: 136 },
        { x: 255, y: 255 },
      ],
    },
  },
  {
    id: 'moody-forest',
    name: 'Moody Forest',
    kind: 'color',
    adjustments: {
      exposure: -0.3,
      temperature: -14,
      tint: 12,
      shadows: -14,
      vibrance: 16,
      dehaze: 0.8,
    },
  },
  {
    id: 'high-key',
    name: 'High Key',
    kind: 'lights',
    // Todo hacia arriba y contraste fuera: la sombra deja de existir. El color
    // is left untouched except for the slight saturation lift that comes with brightening.
    adjustments: {
      exposure: 0.6,
      contrast: -18,
      highlights: -10,
      shadows: 30,
      whites: 12,
      blacks: 18,
      saturation: -6,
      // Positive brightens the edges (Lightroom convention): the inverted vignette
      // remata el fondo hasta el blanco.
      vignette: 10,
      vignetteMidpoint: 50,
      vignetteFeather: 75,
    },
  },
  {
    id: 'low-key',
    name: 'Low Key',
    kind: 'lights',
    // El reverso: casi todo en sombra y un solo golpe de luz. Sin dominante —
    // lo que ordena la imagen es el reparto, no el matiz.
    adjustments: {
      exposure: -0.7,
      contrast: 24,
      highlights: -20,
      shadows: -30,
      whites: -6,
      blacks: -22,
      clarity: 0.4,
      vignette: -35,
      vignetteMidpoint: 40,
      vignetteFeather: 55,
    },
    curves: {
      rgb: [
        { x: 0, y: 0 },
        { x: 72, y: 44 },
        { x: 200, y: 210 },
        { x: 255, y: 255 },
      ],
    },
  },
  {
    id: 'backlight-rescue',
    name: 'Backlight Rescue',
    kind: 'lights',
    // Para el contraluz: cielo quemado y sujeto en sombra. Los dos extremos se
    // van al centro y el microcontraste devuelve el cuerpo que se pierde al
    // comprimir tanto rango.
    adjustments: {
      exposure: 0.2,
      contrast: 8,
      highlights: -60,
      shadows: 55,
      whites: -10,
      blacks: 8,
      vibrance: 8,
      clarity: 0.5,
      dehaze: 0.4,
    },
  },
]

/**
 * Reparte los presets en sus carpetas: las familias van en el orden fijo de
 * {@link PRESET_KINDS} y, dentro de cada una, los presets conservan el orden del
 * catalog. A family with no presets is omitted — an empty folder only invites
 * abrirla para nada.
 *
 * @param presets - Catalog to group.
 */
export function groupPresets(presets: Preset[]): Map<PresetKind, Preset[]> {
  const groups = new Map<PresetKind, Preset[]>()
  for (const kind of PRESET_KINDS) {
    const bucket = presets.filter((preset) => preset.kind === kind)
    if (bucket.length > 0) groups.set(kind, bucket)
  }
  return groups
}

/**
 * Ajustes resultantes de aplicar un preset sobre `base`.
 *
 * `base` son los valores **por defecto**, no los actuales: un preset reemplaza
 * the global edit instead of stacking on top of it. If edits stacked, the same
 * preset would produce a different result depending on prior edits, and the thumbnail
 * would be misleading.
 *
 * @param base - Valores de partida, normalmente `buildInitialAdjustments()`.
 * @param preset - La receta a aplicar.
 */
export function presetAdjustments(
  base: Record<string, number>,
  preset: Preset,
): Record<string, number> {
  return { ...base, ...preset.adjustments }
}

/**
 * Curvas resultantes de un preset: identidad en todo canal que no redefina.
 *
 * Los puntos se copian porque el store los muta al arrastrarlos en el panel de
 * curves, and the catalog is a shared module: without the copy, editing a curve
 * once would change the preset for the rest of the session.
 *
 * @param preset - La receta de la que sacar las curvas.
 */
export function presetCurves(preset: Preset): Curves {
  const curves = buildDefaultCurves()
  for (const [channel, points] of Object.entries(preset.curves ?? {})) {
    curves[channel as ChannelId] = points.map((point) => ({ ...point }))
  }
  return curves
}
