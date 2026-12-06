/// <reference lib="webworker" />
import {
  AutoProcessor,
  env,
  pipeline,
  RawImage,
  SamModel,
  type ProgressInfo,
  type Tensor,
} from '@huggingface/transformers'
import * as ort from 'onnxruntime-web'
import ortWasmMjsUrl from './ort/ort-wasm-simd-threaded.asyncify.mjs?url'
import ortWasmBinaryUrl from './ort/ort-wasm-simd-threaded.asyncify.wasm?url'
import { logger } from '../../logger'
import { chooseMaskIndex, extractAlphaChannel, fitWithin, maskPixelCounts, maskToAlpha } from './alpha'
import { buildPromptArrays } from './prompt'
import { u2netpInputFromRgba, u2netpOutputToAlpha } from './u2netp'
import { SKY_INPUT_MAX, skyAlphaFromRgba } from './sky'
import type { SamPromptArrays } from './prompt'
import { U2NETP_INPUT_SIZE } from './types'
import type {
  EmbedResponse,
  ModelLoadProgress,
  SegmentationRequest,
  SegmentationResponse,
} from './types'

declare const self: DedicatedWorkerGlobalScope

const log = logger.forContext('segmentation.worker')

const MODEL_ID = 'onnx-community/ormbg-ONNX'
const U2NETP_MODEL_PATH = '/models/u2netp/u2netp.onnx'
const SAM_MODEL_ID = 'Xenova/slimsam-77-uniform'

const WASM_PATHS = {
  mjs: ortWasmMjsUrl,
  wasm: ortWasmBinaryUrl,
}

env.allowLocalModels = true
env.allowRemoteModels = false
env.useBrowserCache = false
env.useWasmCache = false
env.localModelPath = '/models/'
const onnx = env.backends.onnx as unknown as { wasm?: { wasmPaths?: typeof WASM_PATHS; numThreads?: number } } | undefined
if (onnx?.wasm !== undefined) {
  onnx.wasm.wasmPaths = WASM_PATHS
  onnx.wasm.numThreads = 1
}
ort.env.wasm.wasmPaths = WASM_PATHS
ort.env.wasm.numThreads = 1

type BackgroundRemover = Awaited<ReturnType<typeof pipeline<'background-removal'>>>

let removerPromise: Promise<BackgroundRemover> | null = null
let u2netpSessionPromise: Promise<ort.InferenceSession> | null = null

function postProgress(message: ModelLoadProgress): void {
  self.postMessage(message)
}

function onLoadProgress(info: ProgressInfo): void {
  if (info.status === 'progress_total') {
    postProgress({
      kind: 'model-progress',
      phase: 'downloading',
      progress: info.progress,
      loaded: info.loaded,
      total: info.total,
    })
  } else if (info.status === 'ready') {
    postProgress({ kind: 'model-progress', phase: 'ready' })
  }
}

async function loadPipeline(): Promise<BackgroundRemover> {
  try {
    log.info(`Loading ${MODEL_ID} (bundled q8, wasm)`)
    const started = performance.now()
    const remover = await pipeline('background-removal', MODEL_ID, {
      device: 'wasm',
      dtype: 'q8',
      progress_callback: onLoadProgress,
    })
    log.info(`${MODEL_ID} ready in ${Math.round(performance.now() - started)}ms`)
    return remover
  } catch (error) {
    log.error(`Could not load ${MODEL_ID}`, error)
    postProgress({ kind: 'model-progress', phase: 'ready' })
    throw error
  }
}

async function ensurePipeline(): Promise<BackgroundRemover> {
  if (removerPromise === null) {
    const attempt = loadPipeline()
    removerPromise = attempt
    attempt.catch(() => {
      if (removerPromise === attempt) removerPromise = null
    })
  }
  return await removerPromise
}

async function loadU2NetpSession(): Promise<ort.InferenceSession> {
  return await ort.InferenceSession.create(U2NETP_MODEL_PATH, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  })
}

async function ensureU2NetpSession(): Promise<ort.InferenceSession> {
  if (u2netpSessionPromise === null) {
    const attempt = loadU2NetpSession()
    u2netpSessionPromise = attempt
    attempt.catch(() => {
      if (u2netpSessionPromise === attempt) u2netpSessionPromise = null
    })
  }
  return await u2netpSessionPromise
}

async function handleU2NetpSegment(
  request: Extract<SegmentationRequest, { op: 'segment' }>,
): Promise<SegmentationResponse> {
  const { id, bitmap } = request
  let inputTensor: ort.Tensor | null = null
  let outputTensors: ort.Tensor[] = []
  let stage = 'load model'
  try {
    const session = await ensureU2NetpSession()
    const canvas = new OffscreenCanvas(U2NETP_INPUT_SIZE, U2NETP_INPUT_SIZE)
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('Could not get a 2D context from the U²-Netp input canvas')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, U2NETP_INPUT_SIZE, U2NETP_INPUT_SIZE)
    const rgba = context.getImageData(0, 0, U2NETP_INPUT_SIZE, U2NETP_INPUT_SIZE).data
    const input = u2netpInputFromRgba(rgba)

    stage = 'model inference'
    const inputName = session.inputNames[0]
    if (inputName === undefined || session.outputNames.length === 0) {
      throw new Error('U²-Netp ONNX graph has no input or output')
    }
    inputTensor = new ort.Tensor('float32', input, [1, 3, U2NETP_INPUT_SIZE, U2NETP_INPUT_SIZE])
    const outputs = await session.run({ [inputName]: inputTensor })
    outputTensors = session.outputNames
      .map((name) => outputs[name])
      .filter((tensor): tensor is ort.Tensor => tensor !== undefined)

    stage = 'alpha extraction'
    const saliency = outputTensors.map((tensor) => tensor.data)
    if (saliency.length === 0 || saliency.some((data) => !(data instanceof Float32Array))) {
      throw new Error('U²-Netp returned unsupported alpha tensors')
    }
    const alpha = u2netpOutputToAlpha(saliency as Float32Array[])
    return {
      kind: 'result',
      id,
      ok: true,
      data: alpha,
      width: U2NETP_INPUT_SIZE,
      height: U2NETP_INPUT_SIZE,
      // The tensor keeps ImageData's top-down row order. Match the ImageBitmap
      // source orientation without flipping these byte-array rows in WebGL.
      unpackFlipY: false,
    }
  } catch (error) {
    log.error(`U²-Netp request ${id} failed during ${stage}`, error)
    return {
      kind: 'result',
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    inputTensor?.dispose()
    for (const tensor of outputTensors) tensor.dispose()
    bitmap.close()
  }
}

/**
 * Generates a sky selection without loading any model, so it works identically
 * in the browser and in the low-memory Linux/Tauri build.
 */
async function handleSkySegment(
  request: Extract<SegmentationRequest, { op: 'segment' }>,
): Promise<SegmentationResponse> {
  const { id, bitmap } = request
  try {
    const scale = Math.min(1, SKY_INPUT_MAX / Math.max(bitmap.width, bitmap.height))
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('Could not get a 2D context from the sky input canvas')
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, width, height)
    const rgba = context.getImageData(0, 0, width, height).data
    const data = skyAlphaFromRgba(rgba, width, height)
    return {
      kind: 'result',
      id,
      ok: true,
      data,
      width,
      height,
      // ImageData rows run top-down, like U²-Netp's byte masks: the renderer
      // uploads them without flipping so the sky lands where the camera saw it.
      unpackFlipY: false,
    }
  } catch (error) {
    log.error(`Sky segmentation request ${id} failed`, error)
    return {
      kind: 'result',
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    bitmap.close()
  }
}

async function handleSegment(
  request: Extract<SegmentationRequest, { op: 'segment' }>,
): Promise<SegmentationResponse> {
  if (request.kind === 'sky') return await handleSkySegment(request)
  if (request.model === 'u2netp') return await handleU2NetpSegment(request)
  const { id, bitmap } = request
  try {
    const remover = await ensurePipeline()
    const { width, height } = fitWithin(bitmap.width, bitmap.height)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context === null) {
      throw new Error('Could not get a 2D context from the OffscreenCanvas')
    }
    context.drawImage(bitmap, 0, 0, width, height)
    const output = await remover(RawImage.fromCanvas(canvas))
    const image = Array.isArray(output) ? output[0] : output
    return { kind: 'result', id, ok: true, ...extractAlphaChannel(image) }
  } catch (error) {
    log.error(`Segmentation request ${id} failed`, error)
    return {
      kind: 'result',
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    bitmap.close()
  }
}

interface SamInputs {
  pixel_values: Tensor
  original_sizes: [number, number][]
  reshaped_input_sizes: [number, number][]
  input_points?: Tensor
  input_labels?: Tensor
  input_boxes?: Tensor
}

interface SamEmbeddings {
  image_embeddings: Tensor
  image_positional_embeddings: Tensor
}

interface SamOutputs {
  pred_masks: Tensor
  iou_scores: Tensor
}

interface SamProcessorLike {
  (image: RawImage, options?: SamPromptArrays): Promise<SamInputs>
  post_process_masks(
    masks: Tensor,
    originalSizes: [number, number][],
    reshapedInputSizes: [number, number][],
  ): Promise<Tensor[]>
}

interface SamModelLike {
  (
    inputs: SamEmbeddings & {
      input_points?: Tensor
      input_labels?: Tensor
      input_boxes?: Tensor
    },
  ): Promise<SamOutputs>
  get_image_embeddings(inputs: { pixel_values: Tensor }): Promise<SamEmbeddings>
}

interface SamBundle {
  model: SamModelLike
  processor: SamProcessorLike
}

interface EmbeddedImage {
  imageId: number
  embeddings: SamEmbeddings
  rawImage: RawImage
  width: number
  height: number
}

let samPromise: Promise<SamBundle> | null = null
let embedded: EmbeddedImage | null = null
/**
 * Newest decode id per coalescing key (one key per mask). A prompt that has
 * been superseded before its turn in the queue is answered immediately instead
 * of running the decoder: while the user is still refining, only the final
 * prompt matters.
 */
const latestDecodeByKey = new Map<string, number>()

async function loadSam(): Promise<SamBundle> {
  try {
    log.info(`Loading ${SAM_MODEL_ID} (bundled q8, wasm)`)
    const started = performance.now()
    const [model, processor] = await Promise.all([
      SamModel.from_pretrained(SAM_MODEL_ID, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: onLoadProgress,
      }) as unknown as Promise<SamModelLike>,
      AutoProcessor.from_pretrained(SAM_MODEL_ID, {
        progress_callback: onLoadProgress,
      }) as unknown as Promise<SamProcessorLike>,
    ])
    log.info(`${SAM_MODEL_ID} ready in ${Math.round(performance.now() - started)}ms`)
    return { model, processor }
  } catch (error) {
    log.error(`Could not load ${SAM_MODEL_ID}`, error)
    postProgress({ kind: 'model-progress', phase: 'ready' })
    throw error
  }
}

async function ensureSam(): Promise<SamBundle> {
  if (samPromise === null) {
    const attempt = loadSam()
    samPromise = attempt
    attempt.catch(() => {
      if (samPromise === attempt) samPromise = null
    })
  }
  return await samPromise
}

async function handleEmbed(
  request: Extract<SegmentationRequest, { op: 'embed' }>,
): Promise<EmbedResponse> {
  const { id, imageId, bitmap } = request
  // A new image invalidates every prompt aimed at the previous embedding.
  latestDecodeByKey.clear()
  try {
    const { model, processor } = await ensureSam()
    const { width, height } = fitWithin(bitmap.width, bitmap.height)
    const canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext('2d')
    if (context === null) {
      throw new Error('Could not get a 2D context from the OffscreenCanvas')
    }
    context.drawImage(bitmap, 0, 0, width, height)
    const rawImage = RawImage.fromCanvas(canvas)
    const inputs = await processor(rawImage)
    const embeddings = await model.get_image_embeddings({ pixel_values: inputs.pixel_values })
    embedded = { imageId, embeddings, rawImage, width, height }
    return { kind: 'embedded', id, imageId, ok: true }
  } catch (error) {
    log.error(`Embed request ${id} failed`, error)
    return {
      kind: 'embedded',
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  } finally {
    bitmap.close()
  }
}

async function handleDecode(
  request: Extract<SegmentationRequest, { op: 'decode' }>,
): Promise<SegmentationResponse> {
  const { id, imageId, prompt } = request
  try {
    if (embedded === null || embedded.imageId !== imageId) {
      throw new Error('No cached embedding for this image; re-embed required')
    }
    if (prompt.points.length === 0 && prompt.box === null) {
      throw new Error('Empty prompt: at least one point or a box is required')
    }
    const { model, processor } = await ensureSam()
    const { rawImage, width, height, embeddings } = embedded
    const options = buildPromptArrays(prompt, width, height)
    const inputs = await processor(rawImage, options)
    const outputs = await model({
      ...embeddings,
      input_points: inputs.input_points,
      input_labels: inputs.input_labels,
      input_boxes: inputs.input_boxes,
    })
    const masks = await processor.post_process_masks(
      outputs.pred_masks,
      inputs.original_sizes,
      inputs.reshaped_input_sizes,
    )
    const maskTensor = masks[0]
    const candidates = maskTensor.dims[1]
    const maskHeight = maskTensor.dims[2]
    const maskWidth = maskTensor.dims[3]
    const scores = outputs.iou_scores.data as unknown as Float32Array
    const data = maskTensor.data as unknown as Uint8Array
    const pixels = maskPixelCounts(data, candidates, maskWidth * maskHeight)
    const ambiguous = prompt.points.length <= 1 && prompt.box === null
    // SAM can return similarly scored candidates that do not actually honour
    // the user's point prompts. Exclude those candidates before applying the
    // size/granularity heuristic, otherwise an ambiguous click can paint a
    // nearby but unrelated object red. Keep the ordinary choice as a fallback
    // in case quantisation or a boundary click leaves no candidate satisfying
    // every constraint.
    const constrainedScores = Float32Array.from(scores)
    const constrainedPixels = [...pixels]
    let hasConstrainedCandidate = false
    for (let candidate = 0; candidate < candidates; candidate++) {
      const start = candidate * maskWidth * maskHeight
      let matches = true
      for (const point of prompt.points) {
        const x = Math.min(maskWidth - 1, Math.max(0, Math.floor(point.x * maskWidth)))
        const y = Math.min(maskHeight - 1, Math.max(0, Math.floor(point.y * maskHeight)))
        const selected = data[start + y * maskWidth + x] !== 0
        if (point.label === 1) {
          if (!selected) matches = false
        } else if (selected) {
          matches = false
        }
      }
      // Box-only prompts get a synthetic centre point for the processor, but
      // the original prompt has no point labels to validate here.
      if (matches) {
        hasConstrainedCandidate = true
      } else {
        constrainedScores[candidate] = Number.NEGATIVE_INFINITY
        constrainedPixels[candidate] = 0
      }
    }
    const index = chooseMaskIndex(
      hasConstrainedCandidate ? constrainedScores : scores,
      hasConstrainedCandidate ? constrainedPixels : pixels,
      ambiguous,
      prompt.granularity,
    )
    const alpha = maskToAlpha(data, index, maskWidth, maskHeight)
    return { kind: 'result', id, ok: true, ...alpha }
  } catch (error) {
    log.error(`Decode request ${id} failed`, error)
    return {
      kind: 'result',
      id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

const SUPERSEDED_ERROR = 'Superseded by a newer prompt'

function runRequest(
  request: SegmentationRequest,
): Promise<SegmentationResponse | EmbedResponse> {
  if (
    request.op === 'decode' &&
    request.key !== undefined &&
    latestDecodeByKey.get(request.key) !== request.id
  ) {
    return Promise.resolve({
      kind: 'result',
      id: request.id,
      ok: false,
      error: SUPERSEDED_ERROR,
    })
  }
  return request.op === 'segment'
    ? handleSegment(request)
    : request.op === 'embed'
      ? handleEmbed(request)
      : handleDecode(request)
}

function postResponse(response: SegmentationResponse | EmbedResponse): void {
  if (response.kind === 'result' && response.ok) {
    self.postMessage(response, [response.data.buffer])
  } else {
    self.postMessage(response)
  }
}

function postUnexpectedFailure(request: SegmentationRequest, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  log.error(`Request ${request.id} failed`, error)
  if (request.op === 'embed') {
    self.postMessage({ kind: 'embedded', id: request.id, ok: false, error: message })
  } else {
    self.postMessage({ kind: 'result', id: request.id, ok: false, error: message })
  }
}

/**
 * One job at a time. ORT's wasm heap never shrinks, so letting several decodes
 * overlap multiplies both the transient buffers and the peak under the same
 * 4 GiB memory — the difference between a few hundred MB and WebKit's own
 * out-of-memory killer.
 */
let queue: Promise<void> = Promise.resolve()

self.onmessage = (event: MessageEvent<SegmentationRequest>): void => {
  const request = event.data
  if (request.op === 'decode' && request.key !== undefined) {
    latestDecodeByKey.set(request.key, request.id)
  }
  queue = queue.then(async () => {
    try {
      postResponse(await runRequest(request))
    } catch (error) {
      postUnexpectedFailure(request, error)
    }
  })
}
