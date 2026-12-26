import { invoke } from '@tauri-apps/api/core'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { UsbDeviceInfo } from './useFileExplorer'

interface CameraImage { folder: string; name: string }
interface CameraThumbnail extends CameraImage { dataUrl: string | null }
export interface CameraDetail { dataUrl: string; width: number; height: number; source: 'jpeg' | 'embeddedRaw' }
const keyOf = (image: CameraImage) => JSON.stringify([image.folder, image.name])
const BATCH_SIZE = 4
const CACHE_LIMIT = 150

/** One native preview batch at a time; imports can pause and drain that batch. */
export function useCameraThumbnails(
  device: UsbDeviceInfo | null,
  inventory: readonly CameraImage[],
  visible: readonly CameraImage[],
  enabled: boolean,
  maxDimension = 240,
) {
  // A new inventory/device owns a new cache, even if names and USB IDs repeat.
  const cache = useMemo(() => new Map<string, string | null>(), [device, inventory, maxDimension])
  const details = useMemo(() => new Map<string, CameraDetail>(), [device, inventory])
  const detailErrors = useMemo(() => new Map<string, string>(), [device, inventory])
  const [, refresh] = useState(0)
  const [detailLoadingKey, setDetailLoadingKey] = useState<string | null>(null)
  const inFlight = useRef<Promise<CameraThumbnail[]> | null>(null)
  const detailWork = useRef<Promise<void> | null>(null)
  const paused = useRef(true)
  const waitForPreviewIdle = useCallback(async () => { await inFlight.current?.catch(() => {}) }, [])
  const waitForIdle = useCallback(async () => {
    await detailWork.current?.catch(() => {})
    await waitForPreviewIdle()
  }, [waitForPreviewIdle])
  const pauseAndWait = useCallback(async () => {
    paused.current = true
    await waitForIdle()
  }, [waitForIdle])
  const thumbnailFor = useCallback((image: CameraImage) => cache.get(keyOf(image)), [cache])
  const detailFor = useCallback((image: CameraImage) => details.get(keyOf(image)), [details])
  const detailErrorFor = useCallback((image: CameraImage) => detailErrors.get(keyOf(image)), [detailErrors])
  const requestDetail = useCallback((image: CameraImage) => {
    const key = keyOf(image)
    if (!device || details.has(key) || detailWork.current) return
    paused.current = true
    setDetailLoadingKey(key)
    const work = (async () => {
      await waitForPreviewIdle()
      try {
        const detail = await invoke<CameraDetail>('get_camera_image_detail', {
          device: { bus: device.bus, address: device.address, vendorId: device.vendorId, productId: device.productId }, image,
        })
        if (detail.dataUrl.startsWith('data:image/jpeg;base64,')) details.set(key, detail)
        else detailErrors.set(key, 'Invalid image data returned by camera')
      } catch (error) {
        detailErrors.set(key, error instanceof Error ? error.message : String(error))
      } finally {
        detailWork.current = null
        setDetailLoadingKey(null)
        refresh((value) => value + 1)
      }
    })()
    detailWork.current = work
  }, [device, details, detailErrors, waitForPreviewIdle])

  useEffect(() => {
    let cancelled = false
    paused.current = !enabled || detailLoadingKey !== null
    if (!device || !enabled || detailLoadingKey !== null) return
    const load = async () => {
      await waitForPreviewIdle()
      const missing = visible.filter((image) => !cache.has(keyOf(image)))
      for (let offset = 0; offset < missing.length; offset += BATCH_SIZE) {
        if (cancelled || paused.current) return
        const batch = missing.slice(offset, offset + BATCH_SIZE)
        const request = invoke<CameraThumbnail[]>('get_camera_thumbnails', {
          device: { bus: device.bus, address: device.address, vendorId: device.vendorId, productId: device.productId },
          images: batch,
          ...(maxDimension !== 240 ? { maxDimension } : {}),
        })
        inFlight.current = request
        let response: CameraThumbnail[]
        let unavailable = false
        try {
          response = await request
        } catch {
          response = []
          unavailable = true
        } finally {
          if (inFlight.current === request) inFlight.current = null
        }
        if (cancelled) return
        const results = new Map(response.map((item) => [keyOf(item), item.dataUrl]))
        // A missing camera/driver affects the rest of the page too. Keep the
        // selection usable and avoid repeatedly opening an unavailable camera.
        for (const image of unavailable ? missing.slice(offset) : batch) {
          const value = results.get(keyOf(image))
          cache.set(keyOf(image), typeof value === 'string' && value.startsWith('data:image/jpeg;base64,') ? value : null)
        }
        const cacheLimit = maxDimension > 240 ? 12 : CACHE_LIMIT
        while (cache.size > cacheLimit) cache.delete(cache.keys().next().value!)
        refresh((value) => value + 1)
        if (unavailable) return
      }
    }
    void load()
    return () => { cancelled = true }
  }, [device, visible, cache, enabled, maxDimension, waitForPreviewIdle, detailLoadingKey])

  return { thumbnailFor, detailFor, detailErrorFor, detailLoadingKey, requestDetail, pauseAndWait, waitForIdle }
}
