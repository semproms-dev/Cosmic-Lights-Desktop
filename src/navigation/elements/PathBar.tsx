import { ActionIcon, Box, Group, Slider, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import type { FileExplorer } from '../../editor/useFileExplorer'
import { useEditor, useView } from '../../editor/editorContext'
import { zoomViewAtPoint } from '../../editor/crop'
import { clampZoom } from '../../utils'
import classes from '../styles/FolderNavBar.module.css'
import { IconRefresh } from '@tabler/icons-react'
import { IDENTITY_VIEW } from '../../editor/crop'

interface PathBarProps {
  explorer: FileExplorer
  onOpenFolder: () => void
  /** Used inside the explorer panel, where the bar needs no outer border. */
  inPanel?: boolean
  disabled?: boolean
}

/** Back/forward/up, breadcrumbs, refresh and the native-folder alternative. */
export function PathBar({ explorer, inPanel = false }: PathBarProps) {
  const { t } = useTranslation(['common'])
  const { view, setView } = useView()
  const { isDenoising } = useEditor();

  return (
    <div
      className={`${classes.pathBar} ${inPanel ? classes.inPanel : ''}`}
      aria-label={t('folderNav.navigation')}
    >

      <div className={classes.crumbs} role="group" aria-label={t('folderNav.navigation')}>
        {explorer.breadcrumbs.length === 0 ? (
          <Text size="sm" c="dimmed" className={classes.locationHint}>
            {t('folderNav.library')}
          </Text>
        ) : (
          <Text style={{fontWeight: 'bold'}}>{explorer.path}</Text>
        )}
      </div>
      <Box style={{ marginLeft: 'auto', flex: '0 0 290px' }}>
        <Group gap="xs" wrap="nowrap">
          <ActionIcon
            variant='subtle'
            aria-label={t('denoiseCompare.resetZoom')}
            disabled={isDenoising}
            onClick={async() => {
              setView({ ...IDENTITY_VIEW })
            }}
          >
            <IconRefresh size={16}/>
          </ActionIcon>
          <Text size="sm">{Math.round(view.scale * 100)}%</Text>
          <Slider
            aria-label={t('denoiseCompare.zoom')}
            label={(value) => `${Math.round(value)}%`}
            styles={{ label: { top: 'calc(100% + 8px)' } }}
            min={10}
            max={1000}
            color='gray'
            step={1}
            value={view.scale * 100}
            onChange={(value) => {
              setView((current) => zoomViewAtPoint(current, 0, 0, clampZoom(value / 100)))
            }}
            style={{ flex: 1 }}
          />
        </Group>
      </Box>
    </div>
  )
}
