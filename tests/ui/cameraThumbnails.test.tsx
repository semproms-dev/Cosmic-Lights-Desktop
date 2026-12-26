import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { useCameraThumbnails } from '../../src/editor/useCameraThumbnails'
import type { UsbDeviceInfo } from '../../src/editor/useFileExplorer'

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))
const device: UsbDeviceInfo = { bus: 3, address: 2, vendorId: 0x04a9, productId: 0x32f4,
  kind: 'camera', isCamera: true, model: 'Canon', product: 'Canon', manufacturer: 'Canon', modelSource: 'usb' }
const inventory = Array.from({ length: 6 }, (_, index) => ({ folder: '/DCIM', name: `${index}.CR3` }))
const uri = 'data:image/jpeg;base64,dGh1bWJuYWls'
type Preview = { folder: string; name: string; dataUrl: string | null }
const response = (images: typeof inventory): Preview[] => images.map((image) => ({ ...image, dataUrl: uri }))
beforeEach(() => { vi.resetAllMocks() })

test('loads serialized batches of four and reuses cached thumbnails when revisiting pages', async () => {
  let finish!: (value: Preview[]) => void
  const pending = new Promise<Preview[]>((resolve) => { finish = resolve })
  mocks.invoke.mockImplementation((_command: string, args: { images: typeof inventory }) => mocks.invoke.mock.calls.length === 1 ? pending : Promise.resolve(response(args.images)))
  const { result, rerender } = renderHook(({ visible }) => useCameraThumbnails(device, inventory, visible, true), { initialProps: { visible: inventory } })
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
  expect(mocks.invoke.mock.calls[0][1].images).toHaveLength(4)
  await act(async () => { finish(response(inventory.slice(0, 4))) })
  await waitFor(() => expect(result.current.thumbnailFor(inventory[5])).toBe(uri))
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
  expect(mocks.invoke.mock.calls[1][1].images).toHaveLength(2)
  rerender({ visible: inventory.slice(0, 4) })
  await act(async () => {})
  expect(mocks.invoke).toHaveBeenCalledTimes(2)
})

test('pausing waits for the current batch and prevents queuing the next one', async () => {
  let finish!: (value: Preview[]) => void
  mocks.invoke.mockReturnValue(new Promise<Preview[]>((resolve) => { finish = resolve }))
  const { result } = renderHook(() => useCameraThumbnails(device, inventory, inventory, true))
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
  let drained = false
  const pause = result.current.pauseAndWait().then(() => { drained = true })
  expect(drained).toBe(false)
  await act(async () => { finish(response(inventory.slice(0, 4))); await pause })
  expect(drained).toBe(true)
  expect(mocks.invoke).toHaveBeenCalledOnce()
  expect(result.current.thumbnailFor(inventory[5])).toBeUndefined()
})

test('camera changes discard old previews even when filenames are identical', async () => {
  let finish!: (value: Preview[]) => void
  const pending = new Promise<Preview[]>((resolve) => { finish = resolve })
  mocks.invoke.mockImplementation((_command: string, args: { images: typeof inventory }) => mocks.invoke.mock.calls.length === 1 ? pending : Promise.resolve(response(args.images)))
  const { result, rerender } = renderHook(({ camera }) => useCameraThumbnails(camera, inventory, inventory, true), { initialProps: { camera: device } })
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledOnce())
  rerender({ camera: { ...device, address: 7 } })
  expect(result.current.thumbnailFor(inventory[0])).toBeUndefined()
  await act(async () => { finish(inventory.slice(0, 4).map((image) => ({ ...image, dataUrl: 'data:image/jpeg;base64,b2xk' }))) })
  await waitFor(() => expect(result.current.thumbnailFor(inventory[5])).toBe(uri))
  expect(result.current.thumbnailFor(inventory[0])).toBe(uri)
  expect(mocks.invoke.mock.calls[1][1].device.address).toBe(7)
})

test('an unavailable camera stops further thumbnail batches without blocking selection', async () => {
  mocks.invoke.mockRejectedValue('Camera unavailable')
  const { result } = renderHook(() => useCameraThumbnails(device, inventory, inventory, true))
  await waitFor(() => expect(result.current.thumbnailFor(inventory[5])).toBeNull())
  expect(mocks.invoke).toHaveBeenCalledOnce()
})

test('requesting a larger carousel preview does not reuse a low-resolution thumbnail', async () => {
  mocks.invoke.mockImplementation((_command: string, args: { images: typeof inventory }) => Promise.resolve(response(args.images)))
  const { result, rerender } = renderHook(({ dimension }) => useCameraThumbnails(device, inventory, inventory, true, dimension), { initialProps: { dimension: 240 } })
  await waitFor(() => expect(result.current.thumbnailFor(inventory[5])).toBe(uri))
  const priorCalls = mocks.invoke.mock.calls.length
  rerender({ dimension: 1280 })
  await waitFor(() => expect(mocks.invoke.mock.calls.length).toBeGreaterThan(priorCalls))
  expect(mocks.invoke.mock.calls[priorCalls][1].maxDimension).toBe(1280)
  await waitFor(() => expect(result.current.thumbnailFor(inventory[5])).toBe(uri))
})
