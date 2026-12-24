import { useEffect, useState } from 'react'
import { compileCurveTexture } from './curvesMath'
import { WebGLRenderer } from './gl/renderer'
import type { ImageState } from './image'
import { presetAdjustments, presetCurves, type Preset } from './presets'
import { toRenderAdjustments } from './renderAdjustments'
import type { MaskAlphaCache } from './segmentation/types'
import { logger } from '../logger'

/** Thumbnail canvas width in pixels. Height is derived from the aspect ratio. */
const THUMB_WIDTH = 128

/** Longest side of the source texture, in pixels. */
const SOURCE_MAX = 320

/**
 * Thumbnails show the global edit, without masks: a mask is
 * trabajo del usuario sobre *esta* foto, no parte de la receta.
 */
const NO_ALPHAS: MaskAlphaCache = new Map()

/** Shared empty result, so "nothing rendered yet" is a stable reference. */
const NO_THUMBNAILS: Map<string, string> = new Map()

/**
 * Las miniaturas publicadas junto a la imagen para la que se revelaron. El par
 * es lo que permite descartarlas al abrir otra foto **durante el render**, sin
 * a `setState` in the effect, which would cause a second render with the previous
 * thumbnails still on screen.
 */
interface ThumbnailState {
  source: ImageState
  thumbnails: Map<string, string>
}

/**
 * Revela la imagen abierta una vez por preset, fuera de pantalla, y devuelve las
 * miniaturas como data-URLs indexadas por `Preset.id`.
 *
 * Se recalculan solo al cambiar de imagen, **no** al mover un slider: la
 * thumbnail shows where the preset takes you, not where you are. The texture is
 * uploaded at a reduced size of {@link SOURCE_MAX}, and all passes share a single
 * WebGL context, so rendering the full catalog costs a fraction of a full edit
 * normal.
 *
 * El mapa se publica en cada vuelta, de forma que las filas del panel se van
 * llenando en lugar de aparecer todas de golpe al final.
 *
 * @param presets - Catalog to preview. Must be a stable reference
 *   (a module or `useMemo`): it is an effect dependency.
 * @param image - Imagen abierta, o `null` si no hay ninguna.
 */
export function usePresetThumbnails(
  presets: Preset[],
  image: ImageState,
): Map<string, string> {
  const [state, setState] = useState<ThumbnailState>({
    source: null,
    thumbnails: NO_THUMBNAILS,
  })

  useEffect(() => {
    if (image === null) return

    let cancelled = false
    let renderer: WebGLRenderer | null = null
    let source: ImageBitmap | null = null

    const build = async (): Promise<void> => {
      try {
        const scale = Math.min(1, SOURCE_MAX / Math.max(image.width, image.height))
        source = await createImageBitmap(image.bitmap, {
          resizeWidth: Math.max(1, Math.round(image.width * scale)),
          resizeHeight: Math.max(1, Math.round(image.height * scale)),
          resizeQuality: 'medium',
        })
        // El efecto ha podido limpiarse mientras se reescalaba el bitmap.
        if (cancelled) return

        const canvas = document.createElement('canvas')
        canvas.width = THUMB_WIDTH
        // El aspecto del canvas tiene que igualar el de la imagen: si no, el
        // letterbox del renderer mete bandas negras dentro de la miniatura.
        canvas.height = Math.max(
          1,
          Math.round((THUMB_WIDTH * source.height) / source.width),
        )

        const gl = canvas.getContext('webgl2')
        if (gl === null) throw new Error('WebGL2 not available')

        renderer = new WebGLRenderer(gl)
        renderer.uploadImage(source)
        renderer.setCrop(null, source.width, source.height)

        const built = new Map<string, string>()
        for (const preset of presets) {
          if (cancelled) return
          renderer.uploadCurves(compileCurveTexture(presetCurves(preset)))
          renderer.render(
            toRenderAdjustments(presetAdjustments({}, preset)),
            [],
            NO_ALPHAS,
            null,
            canvas.width,
            canvas.height,
          )
          built.set(preset.id, canvas.toDataURL('image/jpeg', 0.8))
          setState({ source: image, thumbnails: new Map(built) })
        }
      } catch (error) {
        logger.error('usePresetThumbnails: failed to render preset previews', error)
      } finally {
        renderer?.dispose()
        source?.close()
      }
    }

    void build()

    return () => {
      cancelled = true
    }
  }, [presets, image])

  // Thumbnails from the previous image are no longer valid, so they are discarded here,
  // no en el efecto, para que nunca lleguen a pintarse bajo la foto nueva.
  return state.source === image ? state.thumbnails : NO_THUMBNAILS
}
