import type LibRaw from 'libraw-wasm'
import type { Metadata } from 'libraw-wasm'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { readFile } from '@tauri-apps/plugin-fs'
import { logger } from '../logger'
import { decodeImage } from './decodeImage'
import { markFolderPerfOnce } from './folderPerf'
import { rgbToRgba } from './image'
import { readJpegMetadata } from './jpegMetadata'

/** One photo found while browsing a directory. */
export interface PhotoFile {
  /** Absolute path, used to read the bytes and to build the asset URL. */
  path: string
  name: string
  /** RAW files need a decoded thumbnail; developed files can be shown directly. */
  isRaw: boolean
  ratings: string[]
}

/** The three exposure fields the filmstrip shows in each photo's tooltip. */
export interface PhotoMetadata {
  iso: number
  aperture: number
  shutter: number
}

const BYTE_CACHE_LIMIT = 4
// Thumbnails are small JPEG URLs. Native RAW previews point into the persistent
// disk cache; browser-decoded images use object URLs and stay cached for the strip.
const THUMB_CACHE_LIMIT = 600
/** Longest side of a filmstrip thumbnail — the strip only draws 96×60 px. */
const THUMB_EDGE = 180
/** Longest side of the low-quality frame shown while the full photo decodes. */
const PREVIEW_EDGE = 640
/** JPEG quality for both the strip and the first editor frame. */
const PREVIEW_QUALITY = 0.62

/** What one `LibRaw.open()` gives us without ever calling `imageData()`. */
interface RawHeader {
  metadata: PhotoMetadata | null
  thumbnail: NonNullable<Awaited<ReturnType<LibRaw['thumbnailData']>>> | null
}

interface NativeRawPreview {
  thumbnailPath: string | null
  cacheHit: boolean
}

const fileCache = new Map<string, File>()
const thumbCache = new Map<string, string>()
const thumbRequests = new Map<string, Promise<string | null>>()
const failedThumbs = new Set<string>()
// EXIF is tiny compared with the pixels: keeping it for the whole strip costs
// a few dozen bytes per photo and lets the tooltip/sort read it instantly.
const METADATA_CACHE_LIMIT = 600
const metadataCache = new Map<string, PhotoMetadata | null>()
const metadataRequests = new Map<string, Promise<PhotoMetadata | null>>()
const rawHeaderRequests = new Map<string, Promise<RawHeader>>()
const nativeRawPreviewRequests = new Map<string, Promise<NativeRawPreview>>()
const MAX_CONCURRENT_RAW_HEADERS = 2
let activeRawHeaders = 0
const rawHeaderWaiters: Array<{ path: string; start: () => void }> = []

/** Limit full-file RAW reads so a wide filmstrip cannot exhaust WebAssembly memory. */
function acquireRawHeaderSlot(path: string, priority = false): Promise<() => void> {
  if (activeRawHeaders < MAX_CONCURRENT_RAW_HEADERS) {
    activeRawHeaders += 1
    return Promise.resolve(() => releaseRawHeaderSlot())
  }

  return new Promise((resolve) => {
    const waiter = {
      path,
      start: () => resolve(() => releaseRawHeaderSlot()),
    }
    if (priority) rawHeaderWaiters.unshift(waiter)
    else rawHeaderWaiters.push(waiter)
  })
}

function releaseRawHeaderSlot(): void {
  const next = rawHeaderWaiters.shift()
  if (next !== undefined) {
    next.start()
  } else {
    activeRawHeaders -= 1
  }
}

function prioritizeRawHeader(path: string): void {
  const index = rawHeaderWaiters.findIndex((waiter) => waiter.path === path)
  if (index > 0) {
    const [waiter] = rawHeaderWaiters.splice(index, 1)
    if (waiter !== undefined) rawHeaderWaiters.unshift(waiter)
  }
}

function prioritizeNativeRawPreview(path: string): void {
  if (!nativeRawPreviewRequests.has(path)) return
  void invoke<void>('prioritize_raw_photo_preview', { photoPath: path }).catch(() => undefined)
}

function prioritizeNativeRawMetadata(path: string): void {
  if (!metadataRequests.has(path)) return
  void invoke<void>('prioritize_raw_photo_preview', { photoPath: path }).catch(() => undefined)
}

export function prioritizeRawPhotoPreviews(paths: string[]): void {
  void invoke<void>('prioritize_raw_photo_previews', { photoPaths: paths }).catch(() => undefined)
}

function nativeRawPreview(photo: PhotoFile, priority = false): Promise<NativeRawPreview> {
  const pending = nativeRawPreviewRequests.get(photo.path)
  if (pending !== undefined) {
    if (priority) prioritizeNativeRawPreview(photo.path)
    return pending
  }

  const startedAt = performance.now()
  const request = invoke<NativeRawPreview>('get_raw_photo_preview', {
    photoPath: photo.path,
    priority,
  })
    .then((preview) => {
      markFolderPerfOnce('native-raw-preview-ready', {
        durationMs: Math.round((performance.now() - startedAt) * 10) / 10,
        cacheHit: preview.cacheHit,
        hasPreview: preview.thumbnailPath !== null,
        priority,
      })
      return preview
    })
    .finally(() => nativeRawPreviewRequests.delete(photo.path))

  nativeRawPreviewRequests.set(photo.path, request)
  return request
}

function nativeRawMetadata(photo: PhotoFile, priority: boolean): Promise<PhotoMetadata | null> {
  return invoke<PhotoMetadata | null>('get_raw_photo_metadata', {
    photoPath: photo.path,
    priority,
  })
}

/** LRU insert: the least recently used entry is the first Map key. */
function remember<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  if (map.has(key)) {
    map.delete(key)
  }
  while (map.size >= limit) {
    const oldest = map.keys().next().value
    if (oldest === undefined) break
    map.delete(oldest)
  }
  map.set(key, value)
}

/**
 * `readFile` types its bytes with a generic ArrayBufferLike; Blob needs an
 * ArrayBuffer-backed view. Tauri already returns one, so copy only when the
 * view is offset or backed by something else (SharedArrayBuffer).
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
    ? bytes.buffer
    : (() => {
        const copy = new Uint8Array(bytes.length)
        copy.set(bytes)
        return copy.buffer as ArrayBuffer
      })()
}

function bytesToFile(bytes: Uint8Array, name: string): File {
  return new File([toArrayBuffer(bytes)], name)
}

/**
 * Reads the bytes needed by {@link decodeImage}, caching a few recently used
 * photos so moving back and forth in the strip does not re-read the same file.
 *
 * The `File` itself is cached, not a copy of its bytes: rebuilding a 40–80 MB
 * RAW `File` on every photo change was a needless main-thread memcpy.
 */
export async function readPhotoFile(photo: PhotoFile): Promise<File> {
  const cached = fileCache.get(photo.path)
  if (cached !== undefined) return cached

  const file = bytesToFile(await readFile(photo.path), photo.name)
  remember(fileCache, photo.path, file, BYTE_CACHE_LIMIT)
  return file
}

/** Draws RGBA pixels into a canvas and encodes a small JPEG object URL. */
async function encodePreview(
  rgba: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
): Promise<string> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context === null) throw new Error('no 2D canvas available')
  context.putImageData(new ImageData(rgba, width, height), 0, 0)
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', PREVIEW_QUALITY)
  })
  if (blob === null) throw new Error('could not encode the preview')
  return URL.createObjectURL(blob)
}

/** Keeps only the exposure fields the UI uses; a photo with none has no tooltip line. */
function pickMetadata(metadata: Metadata | null | undefined): PhotoMetadata | null {
  if (metadata === null || metadata === undefined) return null
  const iso = metadata.iso_speed ?? 0
  const aperture = metadata.aperture ?? 0
  const shutter = metadata.shutter ?? 0
  return iso === 0 && aperture === 0 && shutter === 0 ? null : { iso, aperture, shutter }
}

/**
 * One `open()` per RAW, shared by the thumbnail and the tooltip.
 *
 * LibRaw's worker serializes calls, so asking for `metadata()` and
 * `thumbnailData()` on the same instance is cheap; opening a second instance
 * for the very same file was the expensive part. In-flight requests are
 * deduplicated for the case where a slide enters the viewport while its
 * metadata is already being read by a sort.
 */
function readRawHeader(photo: PhotoFile, priority = false): Promise<RawHeader> {
  const pending = rawHeaderRequests.get(photo.path)
  if (pending !== undefined) {
    if (priority) prioritizeRawHeader(photo.path)
    return pending
  }

  const request = (async (): Promise<RawHeader> => {
    let raw: LibRaw | null = null
    const releaseSlot = await acquireRawHeaderSlot(photo.path, priority)
    try {
      const [{ default: LibRawClass }, file] = await Promise.all([
        import('libraw-wasm'),
        readPhotoFile(photo),
      ])
      const bytes = await file.arrayBuffer()
      raw = new LibRawClass()
      await raw.open(new Uint8Array(bytes), {})
      let metadata: PhotoMetadata | null = null
      try {
        metadata = pickMetadata(await raw.metadata(false))
      } catch (error) {
        // Some bodies expose a preview but no standard EXIF block; the strip
        // still gets its thumbnail, just without an exposure line.
        logger.warn(`No EXIF for ${photo.name}: ${String(error)}`)
      }
      const thumb = await raw.thumbnailData()
      return { metadata, thumbnail: thumb ?? null }
    } finally {
      raw?.dispose()
      rawHeaderRequests.delete(photo.path)
      releaseSlot()
    }
  })()

  rawHeaderRequests.set(photo.path, request)
  return request
}

/**
 * Uses the camera's embedded JPEG preview when it has one. `LibRaw.open()` only
 * identifies the file; the expensive `unpack()` + `dcraw_process()` demosaic
 * happens in `imageData()`, which this path never calls. A 100-RAW directory
 * therefore costs 100 small preview extractions instead of 100 full decodes.
 *
 * The bytes and the header come from {@link readPhotoFile} /
 * {@link readRawHeader}, so the strip and the tooltip never open the same RAW
 * twice in a row.
 *
 * @returns An object URL, or null when the file has no usable embedded preview.
 */
async function embeddedRawPreview(photo: PhotoFile, priority = false): Promise<string | null> {
  const { metadata, thumbnail: thumb } = await readRawHeader(photo, priority)
  remember(metadataCache, photo.path, metadata, METADATA_CACHE_LIMIT)
  if (thumb === null || thumb.data.length === 0) return null
  if (thumb.format === 'jpeg') {
    return URL.createObjectURL(new Blob([toArrayBuffer(thumb.data)], { type: 'image/jpeg' }))
  }
  if (thumb.format === 'bitmap' && thumb.width > 0 && thumb.height > 0) {
    return await encodePreview(
      rgbToRgba(thumb.data, thumb.width, thumb.height),
      thumb.width,
      thumb.height,
    )
  }
  return null
}

/**
 * Exposure data for one directory photo, read from headers only.
 *
 * Read metadata only for the open photo (or when metadata sorting is requested).
 * RAW headers use the native reader, with LibRaw as a fallback. Results live in
 * a small LRU keyed by path.
 */
export async function photoMetadata(
  photo: PhotoFile,
  priority = false,
): Promise<PhotoMetadata | null> {
  const cached = metadataCache.get(photo.path)
  if (cached !== undefined) return cached
  const pending = metadataRequests.get(photo.path)
  if (pending !== undefined) {
    if (priority) prioritizeNativeRawMetadata(photo.path)
    return pending
  }

  const request = (async (): Promise<PhotoMetadata | null> => {
    try {
      let metadata: PhotoMetadata | null
      if (photo.isRaw) {
        try {
          metadata = await nativeRawMetadata(photo, priority)
        } catch (error) {
          logger.warn(`Native EXIF read failed for ${photo.name}; using the fallback: ${String(error)}`)
          metadata = null
        }
        if (metadata === null) metadata = (await readRawHeader(photo, priority)).metadata
      } else {
        metadata = pickMetadata(await readJpegMetadata(await readPhotoFile(photo)))
      }
      remember(metadataCache, photo.path, metadata, METADATA_CACHE_LIMIT)
      return metadata
    } catch (error) {
      logger.warn(`Could not read EXIF for ${photo.name}: ${String(error)}`)
      remember(metadataCache, photo.path, null, METADATA_CACHE_LIMIT)
      return null
    } finally {
      metadataRequests.delete(photo.path)
    }
  })()

  metadataRequests.set(photo.path, request)
  return request
}

/**
 * Builds a tiny JPEG for a developed photo.
 *
 * `createImageBitmap` scales while decoding, so a 45 MP JPEG never becomes a
 * 180 MP RGBA buffer on the main thread. Only `resizeWidth` is passed: the
 * browser derives the height from the intrinsic ratio (passing both would
 * stretch portrait shots). A final canvas draw caps extreme panoramas too.
 */
async function developedThumbnail(photo: PhotoFile): Promise<string> {
  const file = await readPhotoFile(photo)
  const bitmap = await createImageBitmap(file, {
    imageOrientation: 'from-image',
    resizeWidth: THUMB_EDGE,
    resizeQuality: 'low',
  })
  try {
    const scale = Math.min(1, THUMB_EDGE / bitmap.height)
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (context === null) throw new Error('no 2D canvas available')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/jpeg', PREVIEW_QUALITY)
    })
    if (blob === null) throw new Error('could not encode the preview')
    return URL.createObjectURL(blob)
  } finally {
    bitmap.close()
  }
}

/**
 * Builds a small JPEG preview for any photo in a directory. Results are cached
 * and requests deduplicated: the strip can ask for the same thumbnail from
 * several render passes without decoding the file more than once.
 *
 * @returns A preview URL, or null when the file cannot be decoded.
 */
export async function photoThumbnail(photo: PhotoFile, priority = false): Promise<string | null> {
  const cached = thumbCache.get(photo.path)
  if (cached !== undefined) return cached
  if (failedThumbs.has(photo.path)) return null

  const inFlight = thumbRequests.get(photo.path)
  if (inFlight !== undefined) {
    if (priority) {
      prioritizeRawHeader(photo.path)
      prioritizeNativeRawPreview(photo.path)
    }
    return inFlight
  }

  const request = (async (): Promise<string | null> => {
    try {
      let url: string | null
      if (photo.isRaw) {
        let nativePreview: NativeRawPreview
        try {
          nativePreview = await nativeRawPreview(photo, priority)
        } catch (error) {
          logger.warn(`Native preview read failed for ${photo.name}; using the fallback: ${String(error)}`)
          nativePreview = { thumbnailPath: null, cacheHit: false }
        }
        url = nativePreview.thumbnailPath === null
          ? null
          : convertFileSrc(nativePreview.thumbnailPath.replace(/\\/g, '/'))
        if (url === null) {
          // Keep the existing decoder path for RAW formats without an embedded
          // EXIF JPEG; supported previews are now read and cached by Rust.
          url = await embeddedRawPreview(photo, priority)
        }
        if (url === null) {
          // No embedded preview (or an unsupported format): fall back to a real
          // decode, but skip noise/histogram — a thumbnail needs only pixels.
          const releaseSlot = await acquireRawHeaderSlot(photo.path, priority)
          try {
            const file = await readPhotoFile(photo)
            const decoded = await decodeImage(file, { analyze: false })
            remember(metadataCache, photo.path, pickMetadata(decoded.metadata), METADATA_CACHE_LIMIT)
            const bitmap = decoded.bitmap
            try {
              const scale = Math.min(1, THUMB_EDGE / Math.max(bitmap.width, bitmap.height))
              const canvas = document.createElement('canvas')
              canvas.width = Math.max(1, Math.round(bitmap.width * scale))
              canvas.height = Math.max(1, Math.round(bitmap.height * scale))
              const context = canvas.getContext('2d')
              if (context === null) throw new Error('no 2D canvas available')
              context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
              const blob = await new Promise<Blob | null>((resolve) => {
                canvas.toBlob(resolve, 'image/jpeg', PREVIEW_QUALITY)
              })
              if (blob === null) throw new Error('could not encode the preview')
              url = URL.createObjectURL(blob)
            } finally {
              // The full-size RAW frame is never needed after the preview is drawn.
              bitmap.close()
            }
          } finally {
            releaseSlot()
          }
        }
      } else {
        url = await developedThumbnail(photo)
      }
      if (url === null) return null

      if (thumbCache.has(photo.path)) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url)
        return thumbCache.get(photo.path) ?? null
      }
      if (thumbCache.size >= THUMB_CACHE_LIMIT) {
        const oldest = thumbCache.keys().next().value
        if (oldest !== undefined) {
          const stale = thumbCache.get(oldest)
          thumbCache.delete(oldest)
          if (stale?.startsWith('blob:')) URL.revokeObjectURL(stale)
        }
      }
      thumbCache.set(photo.path, url)
      return url
    } catch (error) {
      failedThumbs.add(photo.path)
      logger.warn(`could not build a preview for ${photo.name}: ${String(error)}`)
      return null
    } finally {
      thumbRequests.delete(photo.path)
    }
  })()

  thumbRequests.set(photo.path, request)
  return request
}

/**
 * The first frame the editor paints when a photo is opened. It comes from the
 * same cached JPEG the strip uses, so the low-quality frame is usually already
 * in memory — no second disk read and no demosaic. The caller owns the bitmap
 * and must close it when the full-resolution frame replaces it.
 */
export async function photoPreviewBitmap(photo: PhotoFile): Promise<ImageBitmap | null> {
  const url = await photoThumbnail(photo, true)
  if (url === null) return null
  try {
    const blob = await (await fetch(url)).blob()
    return await createImageBitmap(blob, {
      resizeWidth: PREVIEW_EDGE,
      resizeQuality: 'low',
      imageOrientation: 'from-image',
    })
  } catch (error) {
    logger.warn(`could not prepare the editor preview of ${photo.name}: ${String(error)}`)
    return null
  }
}

/**
 * Same progressive first frame for files opened with the picker or dropped on
 * the canvas (no `PhotoFile` / path involved). RAW bytes cannot be decoded by
 * the browser, so those simply skip the preview and use the normal loader.
 */
export async function quickFilePreview(file: File): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(file, {
      resizeWidth: PREVIEW_EDGE,
      resizeQuality: 'low',
      imageOrientation: 'from-image',
    })
  } catch {
    return null
  }
}
