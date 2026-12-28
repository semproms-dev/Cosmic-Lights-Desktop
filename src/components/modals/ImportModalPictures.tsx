import { ActionIcon, Button, Checkbox, Group, Modal, Paper, Progress, Stack, Text, TextInput, Tooltip } from '@mantine/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { type UsbDeviceInfo, useFileExplorer } from '../../editor/useFileExplorer'
import { IconCamera, IconDeviceMobile, IconFileImport, IconSearch, IconTableImport } from '@tabler/icons-react'
import { Channel, invoke } from '@tauri-apps/api/core'
import { open as chooseFolder } from '@tauri-apps/plugin-dialog'
import { modals } from '@mantine/modals'
import { useCameraThumbnails } from '../../editor/useCameraThumbnails'
import { CameraImageCarousel } from './CameraImageCarousel'

interface ImportProgress {
  total: number | null
  processed: number
  imported: number
  failed: number
  currentFile: string | null
}

interface CameraImportResult {
  folderPath: string
  total: number
  imported: number
  failed: number
  failures: Array<{ folder: string; name: string; error: string }>
}

interface CameraImage {
  folder: string
  name: string
}

const imageKey = (image: CameraImage) => JSON.stringify([image.folder, image.name])

export function ImportModalPictures({
  opened,
  onClose,
  onImported,
}: {
  opened: boolean
  onClose: () => void
  onImported: (folderPath: string) => Promise<void>
}) {
  const { t } = useTranslation(['common'])
  const { readDevices, errorKey } = useFileExplorer(false)
  const [devices, setDevices] = useState<UsbDeviceInfo[]>([])
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [importingDevice, setImportingDevice] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [progressModalOpen, setProgressModalOpen] = useState(false)
  const [progressInSeparateModal, setProgressInSeparateModal] = useState(false)

  const [manualDevice, setManualDevice] = useState<UsbDeviceInfo | null>(null)
  const [manualLoading, setManualLoading] = useState(false)
  const [cameraImages, setCameraImages] = useState<CameraImage[]>([])
  const [selectedImages, setSelectedImages] = useState<Set<string>>(new Set())
  const [imageFilter, setImageFilter] = useState('')
  const [imageIndex, setImageIndex] = useState(0)
  const [errorDeleting, setErrorDeleting] = useState<string>('');
  const filteredImages = useMemo(() => {
    const query = imageFilter.trim().toLocaleLowerCase()
    return cameraImages.filter((image) => `${image.folder}/${image.name}`.toLocaleLowerCase().includes(query))
  }, [cameraImages, imageFilter])
  const selectedVisible = useMemo(() => filteredImages.filter((image) => selectedImages.has(imageKey(image))).length,
    [filteredImages, selectedImages])
  const currentImageIndex = Math.min(imageIndex, Math.max(0, filteredImages.length - 1))
  const activeImage = filteredImages[currentImageIndex]
  const previewImages = useMemo(() => [currentImageIndex, currentImageIndex + 1, currentImageIndex - 1]
    .filter((index) => index >= 0 && index < filteredImages.length)
    .map((index) => filteredImages[index]), [filteredImages, currentImageIndex])
  const { thumbnailFor, detailFor, detailErrorFor, detailLoadingKey, requestDetail, pauseAndWait: pauseThumbnails, waitForIdle: waitForThumbnails } = useCameraThumbnails(
    manualDevice, cameraImages, previewImages, opened && importingDevice === null, 1280,
  )

  const [progress, setProgress] = useState<ImportProgress | null>(null)
  const [importResult, setImportResult] = useState<CameraImportResult | null>(null)
  // Refs guard the interval and double clicks before React commits state.
  const importBusy = useRef(false)
  const scanning = useRef(false)

  const finishImport = () => {
    importBusy.current = false
    setImportingDevice(null)
  }

  const clearManualSelection = () => {
    setManualDevice(null)
    setCameraImages([])
    setSelectedImages(new Set())
    setImageFilter('')
    setImageIndex(0)
  }

  const startProcessImport = async (device: UsbDeviceInfo, numPictures: number, images?: CameraImage[]) => {
    let receiveProgress = true
    try {
      if (numPictures <= 0) {
        setImportError(t('importModalPictures.noImages'))
        return
      }
      await pauseThumbnails()
      const destination = await chooseFolder({
        directory: true,
        multiple: false,
        title: t('importModalPictures.chooseDestination'),
      })
      if (typeof destination !== 'string') return

      setProgressInSeparateModal(images !== undefined)
      setProgressModalOpen(images !== undefined)
      setProgress({ total: null, processed: 0, imported: 0, failed: 0, currentFile: null })
      const onProgress = new Channel<ImportProgress>()
      onProgress.onmessage = (message) => { if (receiveProgress) setProgress(message) }
      const result = await invoke<CameraImportResult>(images ? 'import_selected_camera_images' : 'import_camera_images', {
        device: {
          bus: device.bus,
          address: device.address,
          vendorId: device.vendorId,
          productId: device.productId,
        },
        destination,
        ...(images ? { images } : {}),
        onProgress,
      })
      setImportResult(result)
      // Enumeration at import time is authoritative: the camera contents may
      // have changed since confirmation. Also retain a final summary if a
      // channel message could not be delivered.
      setProgress({ total: result.total, processed: result.imported + result.failed,
        imported: result.imported, failed: result.failed, currentFile: null })
      if (images) {
        setSelectedImages(new Set(result.failures.map(imageKey)))
      }
      if (result.imported === 0) {
        if (result.failed === 0) setImportError(t('importModalPictures.noImages'))
        return
      }
      await onImported(result.folderPath)
      if (result.failed === 0) {
        clearManualSelection()
        setProgressModalOpen(false)
        onClose()
      }
    } catch (error) {
      setProgress(null)
      setImportError(String(error))
    } finally {
      receiveProgress = false
      finishImport()
    }
  }

  const importAuto = async (device: UsbDeviceInfo) => {
    if (importBusy.current || scanning.current) return
    importBusy.current = true
    const key = `${device.bus}-${device.address}`
    setImportingDevice(key)
    setImportError(null)
    setProgress(null)
    setImportResult(null)
    setProgressModalOpen(false)
    setProgressInSeparateModal(false)

    try {
      await pauseThumbnails()
      const numPictures = await invoke<number>('analyze_camera_images', { device })
      if (numPictures === 0) {
        setImportError(t('importModalPictures.noImages'))
        finishImport()
        return
      }

      let confirmed = false
      const cancel = () => { if (!confirmed) finishImport() }
      modals.openConfirmModal({
        title: t('importModalPictures.title'),
        children: (
          <Text size="sm">
            {t('importModalPictures.imagesFound', { count: numPictures })}
          </Text>
        ),
        labels: { confirm: t('confirm.confirm'), cancel: t('confirm.cancel') },
        onCancel: cancel,
        onClose: cancel,
        onConfirm: () => {
          if (confirmed) return
          confirmed = true
          void startProcessImport(device, numPictures)
        },
      })
    } catch (error) {
      setImportError(String(error))
      finishImport()
    }
  }

  const importManual = async (device: UsbDeviceInfo) => {
    if (importBusy.current || scanning.current) return
    importBusy.current = true
    setImportingDevice(`${device.bus}-${device.address}`)
    setManualLoading(true)
    setImportError(null)
    setProgress(null)
    setImportResult(null)
    setProgressModalOpen(false)
    setProgressInSeparateModal(false)
    try {
      await pauseThumbnails()
      const images = await invoke<CameraImage[]>('list_camera_images', {
        device: { bus: device.bus, address: device.address, vendorId: device.vendorId, productId: device.productId },
      })
      if (images.length === 0) {
        setImportError(t('importModalPictures.noImages'))
        return
      }
      setCameraImages(images)
      setSelectedImages(new Set())
      setImageFilter('')
      setImageIndex(0)
      setManualDevice(device)
    } catch (error) {
      setImportError(String(error))
    } finally {
      setManualLoading(false)
      finishImport()
    }
  }

  const importSelection = () => {
    if (!manualDevice || importBusy.current) return
    const images = cameraImages.filter((image) => selectedImages.has(imageKey(image)))
    if (images.length === 0) return
    importBusy.current = true
    setImportingDevice(`${manualDevice.bus}-${manualDevice.address}`)
    setImportError(null)
    setImportResult(null)
    setProgress(null)
    void startProcessImport(manualDevice, images.length, images)
  }

  const searchDevices = async () => {
    if (importBusy.current || scanning.current) return
    scanning.current = true
    setSearching(true)
    try {
      await waitForThumbnails()
      const found = await readDevices()
      setDevices(found.filter((device) => device.kind === 'camera' || device.kind === 'mobile' || device.kind === 'media'))
      setSearched(true)
    } finally {
      scanning.current = false
      setSearching(false)
    }
  }

  useEffect(() => {
    if (!opened || importingDevice !== null || manualDevice !== null) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending || importBusy.current || scanning.current) return;
      pending = true;
      scanning.current = true;
      setSearching(true);
      try {
        await waitForThumbnails();
        if (!active || importBusy.current) return;
        const found = await readDevices();
        if (active) {
          setDevices(found.filter((device) => device.kind === 'camera' || device.kind === 'mobile' || device.kind === 'media'));
          setSearched(true);
        }
      } finally {
        pending = false;
        scanning.current = false;
        setSearching(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => { void refresh(); }, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [opened, readDevices, importingDevice, manualDevice, waitForThumbnails]);

  useEffect(() => {
    if (opened && !importBusy.current) {
      clearManualSelection()
      setProgress(null)
      setImportResult(null)
      setImportError(null)
      setProgressModalOpen(false)
      setProgressInSeparateModal(false)
    }
  }, [opened])

  return (
    <>
    <Modal
      opened={opened}
      onClose={() => { if (!importBusy.current) { clearManualSelection(); onClose() } }}
      closeOnEscape={importingDevice === null}
      closeOnClickOutside={importingDevice === null}
      withCloseButton={importingDevice === null}
      title={t(manualDevice ? 'importModalPictures.selectImages' : 'importModalPictures.title')}
      centered
      size={manualDevice ? 'min(1100px, 95vw)' : 400}
      radius="md"
    >
      <Stack gap="lg">
        {!manualDevice && (
          <>
            {importingDevice === null && !searching && errorKey && <Text c="red">{t(errorKey)}</Text>}
            {!searching && !errorKey && searched && devices.length === 0 && (
              <Text c="dimmed">{t('importModalPictures.noDevices')}</Text>
            )}
            {devices.map((device) => (
              <Paper key={`${device.bus}-${device.address}`} p="sm" radius="md" withBorder>
                <Group wrap="nowrap" gap="sm">
                  {device.kind === 'camera'
                    ? <IconCamera size={20} color="var(--mantine-color-dimmed)" />
                    : <IconDeviceMobile size={20} color="var(--mantine-color-dimmed)" />}
                    <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
                      <Text fw={600} size="sm" truncate>
                        {device.model?.trim() || device.product?.trim() || t('importModalPictures.unknownModel')}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {t(`importModalPictures.kinds.${device.kind}`)}
                      </Text>
                    </Stack>
                    <Group gap={6} wrap="nowrap">
                      <Tooltip label={t('importModalPictures.autoLabel')}>
                        <ActionIcon
                          variant="light"
                          color="gray"
                          size="lg"
                          loading={importingDevice === `${device.bus}-${device.address}` && !manualLoading}
                          aria-label={t('importModalPictures.autoLabel')}
                          disabled={importingDevice !== null || searching}
                          onClick={() => void importAuto(device)}
                        >
                          <IconFileImport size={18} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('importModalPictures.manualLabel')}>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          size="lg"
                          aria-label={t('importModalPictures.manualLabel')}
                          disabled={importingDevice !== null || searching}
                          loading={manualLoading && importingDevice === `${device.bus}-${device.address}`}
                          onClick={() => void importManual(device)}
                        >
                          <IconTableImport size={18} />
                        </ActionIcon>
                      </Tooltip>
                    </Group>
                  </Group>
              </Paper>
            ))}
          </>
        )}
        {manualDevice && (
          <Stack gap="sm">
            <TextInput
              label={t('importModalPictures.searchImages')}
              value={imageFilter}
              disabled={importingDevice !== null}
              onChange={(event) => { setImageFilter(event.currentTarget.value); setImageIndex(0) }}
            />
            <Checkbox
              label={t('importModalPictures.selectAllResults')}
              checked={filteredImages.length > 0 && selectedVisible === filteredImages.length}
              indeterminate={selectedVisible > 0 && selectedVisible < filteredImages.length}
              disabled={importingDevice !== null || filteredImages.length === 0}
              onChange={(event) => {
                const checked = event.currentTarget.checked
                setSelectedImages((current) => {
                  const next = new Set(current)
                  for (const image of filteredImages) {
                    if (checked) next.add(imageKey(image))
                    else next.delete(imageKey(image))
                  }
                  return next
                })
              }}
            />
            <Text size="sm" c="dimmed" aria-live="polite">
              {t('importModalPictures.selectedCount', { selected: selectedImages.size, total: cameraImages.length })}
            </Text>
            <CameraImageCarousel
              images={filteredImages}
              index={currentImageIndex}
              source={activeImage ? thumbnailFor(activeImage) : undefined}
              detail={activeImage ? detailFor(activeImage) : undefined}
              detailError={activeImage ? detailErrorFor(activeImage) : undefined}
              detailLoading={activeImage ? imageKey(activeImage) === detailLoadingKey : false}
              onDetailRequest={() => { if (activeImage && !importBusy.current) requestDetail(activeImage) }}
              selected={activeImage ? selectedImages.has(imageKey(activeImage)) : false}
              disabled={importingDevice !== null}
              onIndexChange={setImageIndex}
              onSelectedChange={(checked) => {
                if (!activeImage) return
                setSelectedImages((current) => {
                  const next = new Set(current)
                  if (checked) next.add(imageKey(activeImage))
                  else next.delete(imageKey(activeImage))
                  return next
                })
              }}
              onRemove={(activeImage) => {
                modals.openConfirmModal({
                  title: t('importModalPictures.deletePictureConfirmation'),
                  children: (
                    <Text size="sm">
                      {t('importModalPictures.confirmationDelete', { image: activeImage })}
                    </Text>
                  ),
                  labels: { confirm: t('confirm.confirm'), cancel: t('confirm.cancel') },
                  onConfirm: async() => {
                    const {folder, name} = activeImage;

                    if (!manualDevice || importBusy.current) return
                    importBusy.current = true
                    setImportingDevice(`${manualDevice.bus}-${manualDevice.address}`)
                    setErrorDeleting('')
                    try {
                      await pauseThumbnails()
                      await invoke('delete_camera_image', {
                        folder, name,
                        device: { bus: manualDevice.bus, address: manualDevice.address,
                          vendorId: manualDevice.vendorId, productId: manualDevice.productId },
                      })
                      const key = imageKey(activeImage)
                      setCameraImages((current) => current.filter((image) => imageKey(image) !== key))
                      setSelectedImages((current) => {
                        const next = new Set(current)
                        next.delete(key)
                        return next
                      })
                    } catch(error) {
                      setErrorDeleting(String(error));
                    } finally {
                      finishImport()
                    }
                  }
                })
              }}
            />
            <Group justify="space-between">
              <Button variant="default" disabled={importingDevice !== null} onClick={() => {
                clearManualSelection(); setImportError(null); setImportResult(null); setProgress(null)
              }}>{t('importModalPictures.backToDevices')}</Button>
              <Button disabled={selectedImages.size === 0 || importingDevice !== null} loading={importingDevice !== null} onClick={importSelection}>
                {t('importModalPictures.importSelected', { count: selectedImages.size })}
              </Button>
            </Group>
          </Stack>
        )}
        {progress && !progressInSeparateModal && (
          <Stack gap="xs" aria-live="polite">
            {progress.total === null ? (
              <Text size="sm">{t('importModalPictures.enumeratingImages')}</Text>
            ) : progress.total > 0 ? (
              <>
                <Progress
                  value={Math.min(100, (progress.processed / progress.total) * 100)}
                  aria-label={t(progressInSeparateModal ? 'importModalPictures.importManual' : manualDevice ? 'importModalPictures.importManual' : 'importModalPictures.importAutomatic')}
                />
                <Text size="sm">
                  {t('importModalPictures.importProgress', { processed: progress.processed,
                    total: progress.total, remaining: Math.max(0, progress.total - progress.processed) })}
                </Text>
                {progress.currentFile && (
                  <Text size="xs" c="dimmed" truncate>
                    {t('importModalPictures.currentFile', { name: progress.currentFile })}
                  </Text>
                )}
              </>
            ) : null}
          </Stack>
        )}
        {importResult && (!progressInSeparateModal || !progressModalOpen) && (
          <Stack gap="xs">
            <Text size="sm" c={importResult.failed > 0 ? 'orange' : undefined}>
              {t('importModalPictures.importSummary', { imported: importResult.imported, failed: importResult.failed })}
            </Text>
            {importResult.failures.slice(0, 5).map((failure) => (
              <Text key={`${failure.folder}/${failure.name}`} size="xs" c="red">
                {failure.name}: {failure.error}
              </Text>
            ))}
          </Stack>
        )}
        {errorDeleting && <Text size="sm" c="red" role="alert">{errorDeleting}</Text>}
        {importError && (!progressInSeparateModal || !progressModalOpen) && <Text size="sm" c="red">{importError}</Text>}
        {!manualDevice && !searched && (
          <Text size="sm" c="dimmed">{t('importModalPictures.connectionHint')}</Text>
        )}
        {!manualDevice && <Button
          color="gray"
          variant="light"
          leftSection={<IconSearch size={17} />}
          loading={searching}
          disabled={importingDevice !== null}
          onClick={searchDevices}
          fullWidth
        >
          {t('importModalPictures.searchDevices')}
        </Button>}
      </Stack>
    </Modal>
    <Modal
      opened={opened && progressModalOpen && progressInSeparateModal}
      onClose={() => { if (importingDevice === null) setProgressModalOpen(false) }}
      closeOnEscape={importingDevice === null}
      closeOnClickOutside={importingDevice === null}
      withCloseButton={importingDevice === null}
      title={t('importModalPictures.importProgressTitle')}
      centered
      size="sm"
      radius="md"
    >
      <Stack gap="md" aria-live="polite">
        {progress?.total === null ? (
          <Text size="sm">{t('importModalPictures.enumeratingImages')}</Text>
        ) : progress && progress.total > 0 ? (
          <>
            <Progress value={Math.min(100, (progress.processed / progress.total) * 100)}
              aria-label={t('importModalPictures.importManual')} />
            <Text size="sm">{t('importModalPictures.importProgress', { processed: progress.processed,
              total: progress.total, remaining: Math.max(0, progress.total - progress.processed) })}</Text>
            {progress.currentFile && <Text size="xs" c="dimmed" truncate>
              {t('importModalPictures.currentFile', { name: progress.currentFile })}
            </Text>}
          </>
        ) : null}
        {importResult && <>
          <Text size="sm" c={importResult.failed > 0 ? 'orange' : undefined}>
            {t('importModalPictures.importSummary', { imported: importResult.imported, failed: importResult.failed })}
          </Text>
          {importResult.failures.slice(0, 5).map((failure) => <Text key={`${failure.folder}/${failure.name}`} size="xs" c="red">
            {failure.name}: {failure.error}
          </Text>)}
        </>}
        {importError && <Text size="sm" c="red">{importError}</Text>}
        {importingDevice === null && <Button onClick={() => setProgressModalOpen(false)}>
          {t('importModalPictures.closeProgress')}
        </Button>}
      </Stack>
    </Modal>
    </>
  )
}
