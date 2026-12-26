import { ActionIcon, Box, Button, Checkbox, Group, NumberInput, Paper, Stack, Text, Tooltip } from '@mantine/core'
import { IconChevronLeft, IconChevronRight, IconMinus, IconPlus, IconZoomReset } from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CameraImageThumbnail } from './CameraImageThumbnail'

interface CameraImage { folder: string; name: string }
interface CameraDetail { dataUrl: string; width: number; height: number; source: 'jpeg' | 'embeddedRaw' }
interface CameraImageCarouselProps {
  images: readonly CameraImage[]; index: number; source: string | null | undefined; selected: boolean; disabled: boolean
  detail?: CameraDetail; detailLoading: boolean; detailError?: string
  onDetailRequest: () => void; onIndexChange: (index: number) => void; onSelectedChange: (selected: boolean) => void;
  onRemove: (image: CameraImage) => void;
}

/** Render the active image; the parent prefetches only its immediate neighbors. */
export function CameraImageCarousel({ images, index, source, selected, disabled, detail, detailLoading, detailError,
  onDetailRequest, onIndexChange, onSelectedChange, onRemove }: CameraImageCarouselProps) {
  const { t } = useTranslation(['common'])
  const touch = useRef<{ x: number; y: number } | null>(null)
  const drag = useRef<{ x: number; y: number } | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState(1)
  const [pan, setPan] = useState({ x: 0, y: 0 })
  const image = images[index]
  const imageKey = image ? JSON.stringify([image.folder, image.name]) : ''
  useEffect(() => { setZoom(1); setPan({ x: 0, y: 0 }) }, [imageKey])
  const setZoomLevel = (next: number) => {
    const level = Math.max(1, Math.min(8, next))
    setZoom(level)
    if (level === 1) setPan({ x: 0, y: 0 })
    else if (!detail && !detailError) onDetailRequest()
  }
  const navigate = (next: number) => {
    if (!disabled) onIndexChange(Math.max(0, Math.min(images.length - 1, next)))
  }
  const movePan = (deltaX: number, deltaY: number) => {
    const rect = viewport.current?.getBoundingClientRect()
    if (!rect) return
    setPan((current) => ({
      x: Math.max(-rect.width * (zoom - 1) / 2, Math.min(rect.width * (zoom - 1) / 2, current.x + deltaX)),
      y: Math.max(-rect.height * (zoom - 1) / 2, Math.min(rect.height * (zoom - 1) / 2, current.y + deltaY)),
    }))
  }
  if (!image) return <Text c="dimmed">{t('importModalPictures.noMatches')}</Text>

  return (
    <Paper
      withBorder p="sm" radius="md" role="region" aria-roledescription={t('importModalPictures.carousel')}
      aria-label={t('importModalPictures.imageViewer')} tabIndex={0}
      onKeyDown={(event) => {
        const target = event.target
        if (target instanceof HTMLInputElement && target.type !== 'checkbox') return
        if (event.key === 'ArrowLeft') { event.preventDefault(); navigate(index - 1) }
        if (event.key === 'ArrowRight') { event.preventDefault(); navigate(index + 1) }
        if (event.key === 'Home') { event.preventDefault(); navigate(0) }
        if (event.key === 'End') { event.preventDefault(); navigate(images.length - 1) }
        if (event.key === '+' || event.key === '=') { event.preventDefault(); setZoomLevel(zoom + 1) }
        if (event.key === '-') { event.preventDefault(); setZoomLevel(zoom - 1) }
        if (event.key === '0') { event.preventDefault(); setZoomLevel(1) }
      }}
      onTouchStart={(event) => {
        const target = event.target
        if (zoom > 1 || disabled || (target instanceof Element && target.closest('button,input'))) { touch.current = null; return }
        const point = event.touches[0]
        touch.current = point ? { x: point.clientX, y: point.clientY } : null
      }}
      onTouchEnd={(event) => {
        const point = event.changedTouches[0]
        const start = touch.current
        touch.current = null
        if (!point || !start || zoom > 1) return
        const dx = point.clientX - start.x; const dy = point.clientY - start.y
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.25) navigate(index + (dx < 0 ? 1 : -1))
      }}
    >
      <Stack gap="sm">
        <Box ref={viewport} pos="relative" style={{ touchAction: zoom > 1 ? 'none' : 'pan-y', overflow: 'hidden', cursor: zoom > 1 ? (drag.current ? 'grabbing' : 'grab') : 'default' }}
          onPointerDown={(event) => {
            if (zoom <= 1 || disabled || event.button !== 0) return
            drag.current = { x: event.clientX, y: event.clientY }
            event.currentTarget.setPointerCapture?.(event.pointerId)
          }}
          onPointerMove={(event) => {
            if (!drag.current) return
            const dx = event.clientX - drag.current.x; const dy = event.clientY - drag.current.y
            drag.current = { x: event.clientX, y: event.clientY }; movePan(dx, dy)
          }}
          onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
          onDoubleClick={() => setZoomLevel(zoom > 1 ? 1 : 2)}
        >
          <CameraImageThumbnail key={imageKey} source={detail?.dataUrl ?? source} name={image.name} large zoom={zoom} pan={pan} />
          <ActionIcon pos="absolute" left={12} top="50%" size="xl" radius="xl" variant="filled" color="dark" style={{ transform: 'translateY(-50%)' }}
            aria-label={t('importModalPictures.previousImage')} disabled={disabled || index === 0} onClick={() => navigate(index - 1)}><IconChevronLeft size={24} /></ActionIcon>
          <ActionIcon pos="absolute" right={12} top="50%" size="xl" radius="xl" variant="filled" color="dark" style={{ transform: 'translateY(-50%)' }}
            aria-label={t('importModalPictures.nextImage')} disabled={disabled || index === images.length - 1} onClick={() => navigate(index + 1)}><IconChevronRight size={24} /></ActionIcon>
        </Box>
        <Group justify="space-between" align="center">
          <Group gap="xs">
            <ActionIcon variant="default" aria-label={t('importModalPictures.zoomOut')} disabled={disabled || zoom <= 1} onClick={() => setZoomLevel(zoom - 1)}><IconMinus size={16} /></ActionIcon>
            <Text size="sm" w={48} ta="center" aria-live="polite">{Math.round(zoom * 100)}%</Text>
            <ActionIcon variant="default" aria-label={t('importModalPictures.zoomIn')} disabled={disabled || (!source && !detail) || zoom >= 8} onClick={() => setZoomLevel(zoom + 1)}><IconPlus size={16} /></ActionIcon>
            <ActionIcon variant="default" aria-label={t('importModalPictures.resetZoom')} disabled={disabled || zoom === 1} onClick={() => setZoomLevel(1)}><IconZoomReset size={16} /></ActionIcon>
          </Group>
          <Group gap={'xs'}>
            <Tooltip label={t('importModalPictures.highQualityHint')}>
              <Button size="xs" variant="light" loading={detailLoading} disabled={disabled || !!detail}
              onClick={onDetailRequest}>{t(detail ? 'importModalPictures.highQualityLoaded' : 'importModalPictures.highQuality')}</Button>
            </Tooltip>
            <Tooltip label={t('importModalPictures.removeToolTip')}>
              <Button size='xs' variant='filled' onClick={() => image && onRemove(image)} disabled={disabled}>{t('importModalPictures.removeSelected')}</Button>
            </Tooltip>
          </Group>
        </Group>
        {detail ? <Text size="xs" c="dimmed">{t(detail.source === 'jpeg' ? 'importModalPictures.jpegDetail' : 'importModalPictures.rawDetail', { width: detail.width, height: detail.height })}</Text> : null}
        {detailError && <Text size="xs" c="red" role="status">{t('importModalPictures.highQualityError', { error: detailError })}</Text>}
        <Group justify="space-between" align="center">
          <Stack gap={0} style={{ minWidth: 0, flex: 1 }}><Text fw={600} truncate>{image.name}</Text><Text size="xs" c="dimmed" truncate>{image.folder}</Text></Stack>
          <Checkbox label={t('importModalPictures.selectForImport')} aria-label={t('importModalPictures.selectImage', { name: image.name, folder: image.folder })}
            checked={selected} disabled={disabled} onChange={(event) => onSelectedChange(event.currentTarget.checked)} />
        </Group>
        <Group justify="space-between" align="end">
          <Text size="sm" c="dimmed" aria-live="polite">{t('importModalPictures.imagePosition', { current: index + 1, total: images.length })}</Text>
          <NumberInput label={t('importModalPictures.goToImage')} min={1} max={images.length} value={index + 1} allowDecimal={false} allowNegative={false} clampBehavior="strict"
            disabled={disabled} w={110} onChange={(value) => { if (typeof value === 'number') navigate(value - 1) }} />
        </Group>
      </Stack>
    </Paper>
  )
}
