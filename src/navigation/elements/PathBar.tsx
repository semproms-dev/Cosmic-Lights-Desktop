import { Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import type { FileExplorer } from '../../editor/useFileExplorer'
import classes from '../styles/FolderNavBar.module.css'

interface PathBarProps {
  explorer: FileExplorer
  onOpenFolder: () => void
  /** Used inside the explorer panel, where the bar needs no outer border. */
  inPanel?: boolean
  disabled?: boolean
}

/** Back/forward/up, breadcrumbs, refresh and the native-folder alternative. */
export function PathBar({ explorer, onOpenFolder, inPanel = false, disabled = false }: PathBarProps) {
  const { t } = useTranslation(['common'])
  const navigationDisabled = disabled || explorer.loading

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
    </div>
  )
}
