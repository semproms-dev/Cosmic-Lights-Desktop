import { compileCurveTexture } from './curvesMath'
import type { Curves } from './curves'
import type { ExportFormat } from './exportFormats'
import { FORMAT_CAPS } from './exportFormats'
import { exportDimensions, normalizeQuality } from './export'
import { WebGLRenderer } from './gl/renderer'
import type { CropRegion, ImageState } from './image'
import type { Mask } from './masks'
import type { MaskAlphaCache } from './segmentation/types'
import type { Geometry } from './geometry'
import type { Orientation } from './rotation'
import { toRenderAdjustments } from './renderAdjustments'
import { logger } from '../logger'

export interface RenderExportInput {
  image: NonNullable<ImageState>
  adjustments: Record<string, number>
  curves: Curves
  cropRegion: CropRegion | null
  masks: Mask[]
  maskAlphas: MaskAlphaCache
  orientation: Orientation
  geometry: Geometry
  format: ExportFormat
  quality: number
}

/**
 * Renders the current edit to an in-memory image. Shared by the Export panel
 * and by the MCP `export` tool: both paths must produce byte-identical files.
 * Only native canvas encoders are accepted here; WASM/LUT formats are not
 * available through this route.
 */
export async function renderExportBlob(input: RenderExportInput): Promise<Blob | null> {
  const caps = FORMAT_CAPS[input.format]
  if (!caps.isAvailable || caps.encoder !== 'native') {
    logger.error(`Export: ${input.format} is not yet supported`)
    return null
  }

  const { width, height } = exportDimensions(
    input.cropRegion,
    input.image.width,
    input.image.height,
    input.orientation,
  )

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const gl = canvas.getContext('webgl2')
  if (!gl) throw new Error('WebGL2 not available')

  const renderer = new WebGLRenderer(gl)
  renderer.uploadImage(input.image.bitmap, input.image.noise)
  // An exported file keeps the slow denoise: it must contain the finished
  // result, not a progressive preview slice.
  renderer.setDenoiseQuality('quality', false)
  renderer.uploadCurves(compileCurveTexture(input.curves))
  renderer.setCrop(input.cropRegion, input.image.width, input.image.height)
  renderer.setOrientation(input.orientation)
  renderer.setGeometry(input.geometry)
  renderer.render(
    toRenderAdjustments(input.adjustments),
    input.masks,
    input.maskAlphas,
    null, // no editing overlay in the exported image
    width,
    height,
  )

  try {
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('Canvas toBlob failed'))),
        caps.mime,
        caps.hasQuality ? normalizeQuality(input.quality) : undefined,
      )
    })
  } finally {
    renderer.dispose()
  }
}
