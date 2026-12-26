import { Box, Loader, Tooltip } from '@mantine/core'
import { IconPhotoOff } from '@tabler/icons-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

export function CameraImageThumbnail({ source, name, large = false, zoom = 1, pan = { x: 0, y: 0 } }: { source: string | null | undefined; name: string; large?: boolean; zoom?: number; pan?: { x: number; y: number } }) {
  const { t } = useTranslation(['common'])
  const [failedSource, setFailedSource] = useState<string | null>(null)
  const unavailable = source === null || (typeof source === 'string' && source === failedSource)
  const label = t(source === undefined
    ? (large ? 'importModalPictures.previewLoading' : 'importModalPictures.thumbnailLoading')
    : (large ? 'importModalPictures.previewUnavailable' : 'importModalPictures.thumbnailUnavailable'))

  return (
    <Box w={large ? '100%' : 96} h={large ? 'clamp(260px, 52vh, 640px)' : 72} style={{ flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--mantine-color-default-hover)', borderRadius: 'var(--mantine-radius-sm)', overflow: 'hidden' }}>
      {source && !unavailable ? (
        <img
          src={source}
          alt={t(large ? 'importModalPictures.previewOf' : 'importModalPictures.thumbnailOf', { name })}
          width={large ? undefined : 96}
          height={large ? undefined : 72}
          loading={large ? 'eager' : 'lazy'}
          draggable={false}
          style={{ objectFit: 'contain', ...(large ? { width: '100%', height: '100%', transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transformOrigin: 'center', userSelect: 'none' } : {}) }}
          onError={() => setFailedSource(source)}
        />
      ) : (
        <Tooltip label={label}>
          <Box role="img" aria-label={label}>
            {source === undefined ? <Loader size="xs" /> : <IconPhotoOff size={24} color="var(--mantine-color-dimmed)" />}
          </Box>
        </Tooltip>
      )}
    </Box>
  )
}
