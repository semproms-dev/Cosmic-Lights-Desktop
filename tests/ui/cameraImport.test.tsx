import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import i18n from '../../src/i18n'
import { ImportModalPictures } from '../../src/components/modals/ImportModalPictures'
import type { UsbDeviceInfo } from '../../src/editor/useFileExplorer'
import { renderUi } from './render'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(), thumbnails: vi.fn(), detail: vi.fn(), choose: vi.fn(), readDevices: vi.fn(), confirm: vi.fn(),
}))
interface MockChannel { onmessage: (message: unknown) => void }
vi.mock('@tauri-apps/api/core', () => ({ invoke: (command: string, args: unknown) =>
  command === 'get_camera_thumbnails' ? mocks.thumbnails(args) : command === 'get_camera_image_detail' ? mocks.detail(args) : mocks.invoke(command, args), Channel: class {
  onmessage: (message: unknown) => void = () => {}
} }))
vi.mock('@tauri-apps/plugin-dialog', () => ({ open: mocks.choose }))
vi.mock('@mantine/modals', () => ({ modals: { openConfirmModal: mocks.confirm } }))
vi.mock('../../src/editor/useFileExplorer', () => ({
  useFileExplorer: () => ({ readDevices: mocks.readDevices, errorKey: null }),
}))

const cameras: UsbDeviceInfo[] = [1, 2].map((address) => ({
  bus: 3, address, vendorId: 0x04a9, productId: 0x32f4,
  kind: 'camera', isCamera: true, manufacturer: 'Canon', product: 'Canon Digital Camera',
  model: `Canon ${address}`, modelSource: 'catalog',
}))
const autoLabel = 'Importa todas las imágenes automáticamente'
type Confirmation = { onConfirm: () => void; onCancel: () => void; onClose: () => void }

beforeEach(async () => {
  vi.resetAllMocks()
  await i18n.changeLanguage('es')
  mocks.readDevices.mockResolvedValue(cameras)
  mocks.choose.mockResolvedValue('/photos')
  mocks.invoke.mockResolvedValue(2)
  mocks.thumbnails.mockResolvedValue([])
  mocks.detail.mockResolvedValue({ dataUrl: 'data:image/jpeg;base64,ZGV0YWls', width: 4000, height: 3000, source: 'jpeg' })
})
afterEach(() => { vi.useRealTimers() })

function renderImport() {
  const onImported = vi.fn().mockResolvedValue(undefined)
  const onClose = vi.fn()
  renderUi(<ImportModalPictures opened onClose={onClose} onImported={onImported} />)
  return { onImported, onClose }
}
async function confirmCamera(index = 0) {
  await screen.findByText('Canon 1')
  await waitFor(() => expect(screen.getAllByRole('button', { name: autoLabel })[index]).toBeEnabled())
  fireEvent.click(screen.getAllByRole('button', { name: autoLabel })[index])
  await waitFor(() => expect(mocks.confirm).toHaveBeenCalledOnce())
  const confirmation = mocks.confirm.mock.calls[0][0] as Confirmation
  act(() => { confirmation.onConfirm(); confirmation.onConfirm(); confirmation.onClose() })
}

test('imports the confirmed camera, renders real progress, pauses polling and opens the result', async () => {
  let finish!: (value: unknown) => void
  const pendingImport = new Promise((resolve) => { finish = resolve })
  mocks.invoke.mockImplementation((command: string) => command === 'analyze_camera_images' ? Promise.resolve(2) : pendingImport)
  const { onImported, onClose } = renderImport()
  await confirmCamera(1)
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('import_camera_images', expect.anything()))
  const args = mocks.invoke.mock.calls.find(([command]) => command === 'import_camera_images')![1]
  expect(args.device).toEqual({ bus: 3, address: 2, vendorId: 0x04a9, productId: 0x32f4 })
  expect(args.destination).toBe('/photos')
  act(() => { (args.onProgress as MockChannel).onmessage({ total: 5, processed: 2, imported: 2, failed: 0, currentFile: 'IMG.CR3' }) })
  expect(screen.getByText('2 de 5 imágenes · Quedan 3')).toBeInTheDocument()
  expect(screen.getByText('Descargando: IMG.CR3')).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40')
  const scans = mocks.readDevices.mock.calls.length
  vi.useFakeTimers()
  act(() => { vi.advanceTimersByTime(9000) })
  expect(mocks.readDevices).toHaveBeenCalledTimes(scans)
  vi.useRealTimers()
  await act(async () => { finish({ folderPath: '/photos/import', total: 5, imported: 5, failed: 0, failures: [] }) })
  await waitFor(() => expect(onImported).toHaveBeenCalledWith('/photos/import'))
  expect(onClose).toHaveBeenCalledOnce()
})

test('cancelling the folder picker never starts a transfer and releases the controls', async () => {
  mocks.choose.mockResolvedValue(null)
  const { onImported, onClose } = renderImport()
  await confirmCamera()
  await waitFor(() => expect(screen.getAllByRole('button', { name: autoLabel })[0]).toBeEnabled())
  expect(mocks.invoke).not.toHaveBeenCalledWith('import_camera_images', expect.anything())
  expect(onImported).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test.each([0, 1])('retains the failure summary when %i photos were imported', async (imported) => {
  mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === 'analyze_camera_images' ? 2 : {
    folderPath: '/photos/partial', total: 2, imported, failed: 2 - imported,
    failures: [{ folder: '/DCIM', name: 'BAD.CR3', error: 'USB disconnected' }],
  }))
  const { onImported, onClose } = renderImport()
  await confirmCamera()
  await screen.findByText(`${imported} importadas · ${2 - imported} fallidas`)
  expect(screen.getByText('BAD.CR3: USB disconnected')).toBeInTheDocument()
  if (imported > 0) await waitFor(() => expect(onImported).toHaveBeenCalledWith('/photos/partial'))
  else expect(onImported).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test('a rejected transfer shows the error, clears enumeration and releases the controls', async () => {
  mocks.invoke.mockImplementation((command: string) => command === 'analyze_camera_images'
    ? Promise.resolve(2) : Promise.reject('Camera is busy'))
  renderImport()
  await confirmCamera()
  await screen.findByText('Camera is busy')
  expect(screen.queryByText('Buscando imágenes en la cámara…')).not.toBeInTheDocument()
  await waitFor(() => expect(screen.getAllByRole('button', { name: autoLabel })[0]).toBeEnabled())
})

const manualLabel = 'Selecciona las imágenes que quieres importar'
const inventory = [
  { folder: '/card1', name: 'IMG.CR3' },
  { folder: '/card2', name: 'IMG.CR3' },
  { folder: '/card2', name: 'OTHER.JPG' },
]
async function openManualCamera(index = 0) {
  await screen.findByText('Canon 1')
  await waitFor(() => expect(screen.getAllByRole('button', { name: manualLabel })[index]).toBeEnabled())
  fireEvent.click(screen.getAllByRole('button', { name: manualLabel })[index])
  await screen.findByRole('textbox', { name: 'Buscar por nombre o carpeta' })
}

const goToImage = (position: number) => {
  fireEvent.change(screen.getByLabelText('Ir a imagen'), { target: { value: String(position) } })
}

test('manual import downloads only the chosen folder/name from the chosen camera with selection progress', async () => {
  let finish!: (value: unknown) => void
  const transfer = new Promise((resolve) => { finish = resolve })
  mocks.invoke.mockImplementation((command: string) => command === 'list_camera_images' ? Promise.resolve(inventory) : transfer)
  const { onImported, onClose } = renderImport()
  await openManualCamera(1)
  expect(mocks.invoke).toHaveBeenCalledWith('list_camera_images', { device: { bus: 3, address: 2, vendorId: 0x04a9, productId: 0x32f4 } })
  expect(mocks.choose).not.toHaveBeenCalled()
  expect(screen.getByRole('button', { name: 'Importar 0 imágenes' })).toBeDisabled()
  goToImage(2)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card2' }))
  fireEvent.click(screen.getByRole('button', { name: 'Importar 1 imagen' }))
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('import_selected_camera_images', expect.anything()))
  const args = mocks.invoke.mock.calls.find(([command]) => command === 'import_selected_camera_images')![1]
  expect(args.images).toEqual([{ folder: '/card2', name: 'IMG.CR3' }])
  expect(args.device.address).toBe(2)
  const progressTitle = await screen.findByText('Importando fotografías')
  const progressDialog = progressTitle.closest('[role="dialog"]')
  const selectionDialog = screen.getByRole('textbox', { name: 'Buscar por nombre o carpeta' }).closest('[role="dialog"]')
  expect(progressDialog).not.toBeNull()
  expect(selectionDialog).not.toBeNull()
  act(() => { (args.onProgress as MockChannel).onmessage({ total: 1, processed: 0, imported: 0, failed: 0, currentFile: 'IMG.CR3' }) })
  expect(within(progressDialog as HTMLElement).getByRole('progressbar')).toBeInTheDocument()
  expect(within(selectionDialog as HTMLElement).queryByRole('progressbar')).not.toBeInTheDocument()
  expect(screen.getByText('0 de 1 imágenes · Quedan 1')).toBeInTheDocument()
  await act(async () => { finish({ folderPath: '/photos/selection', total: 1, imported: 1, failed: 0, failures: [] }) })
  await waitFor(() => expect(onImported).toHaveBeenCalledWith('/photos/selection'))
  expect(onClose).toHaveBeenCalledOnce()
  expect(mocks.invoke).not.toHaveBeenCalledWith('import_camera_images', expect.anything())
})

test('loads a full-quality detail image on demand and zoom controls enlarge and reset it', async () => {
  mocks.invoke.mockImplementation((command: string) => command === 'list_camera_images' ? Promise.resolve(inventory) : Promise.resolve({
    folderPath: '/photos/selection', total: 0, imported: 0, failed: 0, failures: [],
  }))
  renderImport()
  await openManualCamera()
  const viewer = screen.getByRole('region', { name: 'Imágenes de la cámara' })
  fireEvent.click(screen.getByRole('button', { name: 'Alta calidad' }))
  await waitFor(() => expect(mocks.detail).toHaveBeenCalledWith({
    device: { bus: 3, address: 1, vendorId: 0x04a9, productId: 0x32f4 }, image: inventory[0],
  }))
  await screen.findByText('JPEG original · 4000 × 3000 px')
  fireEvent.click(screen.getByRole('button', { name: 'Acercar' }))
  expect(within(viewer).getByText('200%')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Restablecer zoom' }))
  expect(within(viewer).getByText('100%')).toBeInTheDocument()
  expect(mocks.detail).toHaveBeenCalledOnce()
})

test('manual select-all applies to search results and cancelling selection never downloads files', async () => {
  mocks.invoke.mockResolvedValue(inventory)
  const { onImported, onClose } = renderImport()
  await openManualCamera()
  fireEvent.change(screen.getByRole('textbox', { name: 'Buscar por nombre o carpeta' }), { target: { value: '/card2' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar todos los resultados' }))
  expect(screen.getByText('2 de 3 seleccionadas')).toBeInTheDocument()
  fireEvent.change(screen.getByRole('textbox', { name: 'Buscar por nombre o carpeta' }), { target: { value: '' } })
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card1' })).not.toBeChecked()
  goToImage(2)
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card2' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Volver a dispositivos' }))
  await waitFor(() => expect(screen.getAllByRole('button', { name: manualLabel })[0]).toBeEnabled())
  expect(mocks.choose).not.toHaveBeenCalled()
  expect(mocks.invoke).toHaveBeenCalledTimes(1)
  expect(onImported).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test('cancelling the manual destination picker retains the image selection for retry', async () => {
  mocks.invoke.mockResolvedValue(inventory)
  mocks.choose.mockResolvedValue(null)
  renderImport()
  await openManualCamera()
  goToImage(3)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar OTHER.JPG en /card2' }))
  fireEvent.click(screen.getByRole('button', { name: 'Importar 1 imagen' }))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Importar 1 imagen' })).toBeEnabled())
  expect(screen.getByRole('checkbox', { name: 'Seleccionar OTHER.JPG en /card2' })).toBeChecked()
  expect(mocks.invoke).not.toHaveBeenCalledWith('import_selected_camera_images', expect.anything())
})

test('after a partial manual import only the failed images stay selected', async () => {
  mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === 'list_camera_images' ? inventory.slice(0, 2) : {
    folderPath: '/photos/partial-selection', total: 2, imported: 1, failed: 1,
    failures: [{ folder: '/card1', name: 'IMG.CR3', error: 'Transfer failed' }],
  }))
  const { onImported, onClose } = renderImport()
  await openManualCamera()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar todos los resultados' }))
  fireEvent.click(screen.getByRole('button', { name: 'Importar 2 imágenes' }))
  await screen.findByText('1 importadas · 1 fallidas')
  await waitFor(() => expect(onImported).toHaveBeenCalledWith('/photos/partial-selection'))
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card1' })).toBeChecked()
  goToImage(2)
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card2' })).not.toBeChecked()
  expect(onClose).not.toHaveBeenCalled()
})

test.each(['empty', 'error'])('manual inventory %s does not start an import and releases the controls', async (scenario) => {
  if (scenario === 'empty') mocks.invoke.mockResolvedValue([])
  else mocks.invoke.mockRejectedValue('Camera disconnected')
  renderImport()
  await screen.findByText('Canon 1')
  await waitFor(() => expect(screen.getAllByRole('button', { name: manualLabel })[0]).toBeEnabled())
  fireEvent.click(screen.getAllByRole('button', { name: manualLabel })[0])
  await screen.findByText(scenario === 'empty' ? 'No se han encontrado imágenes compatibles para importar.' : 'Camera disconnected')
  await waitFor(() => expect(screen.getAllByRole('button', { name: manualLabel })[0]).toBeEnabled())
  expect(mocks.choose).not.toHaveBeenCalled()
})

test('manual selection persists across the carousel and imports the exact chosen subset', async () => {
  const files = Array.from({ length: 51 }, (_, index) => ({ folder: '/DCIM', name: `IMG_${String(index).padStart(3, '0')}.JPG` }))
  mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === 'list_camera_images' ? files : {
    folderPath: '/photos/pages', total: 2, imported: 2, failed: 0, failures: [],
  }))
  renderImport()
  await openManualCamera()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG_000.JPG en /DCIM' }))
  goToImage(51)
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG_050.JPG en /DCIM' }))
  expect(screen.getByText('2 de 51 seleccionadas')).toBeInTheDocument()
  goToImage(1)
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG_000.JPG en /DCIM' })).toBeChecked()
  fireEvent.click(screen.getByRole('button', { name: 'Importar 2 imágenes' }))
  await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith('import_selected_camera_images', expect.anything()))
  const args = mocks.invoke.mock.calls.find(([command]) => command === 'import_selected_camera_images')![1]
  expect(args.images).toEqual([files[0], files[50]])
})

test('the carousel displays a large preview and a broken preview does not disable selection', async () => {
  mocks.invoke.mockResolvedValue(inventory)
  mocks.thumbnails.mockImplementation(({ images }: { images: typeof inventory }) => Promise.resolve(images.map((image) => ({ ...image, dataUrl: 'data:image/jpeg;base64,dGh1bWJuYWls' }))))
  renderImport()
  await openManualCamera()
  const previews = await screen.findAllByAltText('Vista previa de IMG.CR3')
  expect(previews).toHaveLength(1)
  expect(previews[0]).toHaveAttribute('loading', 'eager')
  expect(mocks.thumbnails.mock.calls[0][0].maxDimension).toBe(1280)
  fireEvent.error(previews[0])
  expect(screen.getByRole('img', { name: 'Vista previa no disponible' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card1' }))
  expect(screen.getByRole('button', { name: 'Importar 1 imagen' })).toBeEnabled()
  expect(mocks.choose).not.toHaveBeenCalled()
})

test('importing pauses thumbnail work and waits for the active preview batch before accessing USB', async () => {
  const files = Array.from({ length: 6 }, (_, index) => ({ folder: '/DCIM', name: `IMG_${index}.JPG` }))
  mocks.invoke.mockImplementation((command: string) => Promise.resolve(command === 'list_camera_images' ? files : {
    folderPath: '/photos/with-preview', total: 1, imported: 1, failed: 0, failures: [],
  }))
  let finish!: (value: unknown) => void
  mocks.thumbnails.mockReturnValue(new Promise((resolve) => { finish = resolve }))
  const { onImported } = renderImport()
  await openManualCamera()
  await waitFor(() => expect(mocks.thumbnails).toHaveBeenCalledOnce())
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG_0.JPG en /DCIM' }))
  fireEvent.click(screen.getByRole('button', { name: 'Importar 1 imagen' }))
  expect(mocks.choose).not.toHaveBeenCalled()
  expect(mocks.invoke).not.toHaveBeenCalledWith('import_selected_camera_images', expect.anything())
  await act(async () => { finish([]) })
  await waitFor(() => expect(onImported).toHaveBeenCalledWith('/photos/with-preview'))
  expect(mocks.thumbnails).toHaveBeenCalledOnce()
})

test('carousel buttons and keyboard preserve selection and distinguish identical filenames', async () => {
  mocks.invoke.mockResolvedValue(inventory)
  renderImport()
  await openManualCamera()
  const viewer = screen.getByRole('region', { name: 'Imágenes de la cámara' })
  expect(screen.getByRole('button', { name: 'Imagen anterior' })).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card1' }))
  fireEvent.click(screen.getByRole('button', { name: 'Imagen siguiente' }))
  expect(screen.getByText('Imagen 2 de 3')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card2' })).not.toBeChecked()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card2' }))
  fireEvent.keyDown(viewer, { key: 'ArrowLeft' })
  expect(screen.getByRole('checkbox', { name: 'Seleccionar IMG.CR3 en /card1' })).toBeChecked()
  expect(screen.getByText('2 de 3 seleccionadas')).toBeInTheDocument()
  fireEvent.keyDown(screen.getByLabelText('Ir a imagen'), { key: 'ArrowRight' })
  expect(screen.getByText('Imagen 1 de 3')).toBeInTheDocument()
  fireEvent.keyDown(viewer, { key: 'End' })
  expect(screen.getByText('Imagen 3 de 3')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Imagen siguiente' })).toBeDisabled()
  fireEvent.keyDown(viewer, { key: 'Home' })
  expect(screen.getByText('Imagen 1 de 3')).toBeInTheDocument()
})

test('horizontal swipes navigate the carousel and vertical swipes leave the image unchanged', async () => {
  mocks.invoke.mockResolvedValue(inventory)
  renderImport()
  await openManualCamera()
  const viewer = screen.getByRole('region', { name: 'Imágenes de la cámara' })
  fireEvent.touchStart(viewer, { touches: [{ clientX: 200, clientY: 100 }], changedTouches: [{ clientX: 200, clientY: 100 }] })
  fireEvent.touchEnd(viewer, { changedTouches: [{ clientX: 40, clientY: 110 }] })
  expect(screen.getByText('Imagen 2 de 3')).toBeInTheDocument()
  fireEvent.touchStart(viewer, { touches: [{ clientX: 100, clientY: 200 }], changedTouches: [{ clientX: 100, clientY: 200 }] })
  fireEvent.touchEnd(viewer, { changedTouches: [{ clientX: 110, clientY: 40 }] })
  expect(screen.getByText('Imagen 2 de 3')).toBeInTheDocument()
})
