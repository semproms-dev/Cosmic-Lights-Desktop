import { Fragment } from 'react'
import { ActionIcon, Text, Tooltip } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import {
  ArrowsClockwiseIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CaretUpIcon,
  FolderOpenIcon,
} from '@phosphor-icons/react'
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
      <Tooltip label={t('folderNav.back')} withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          className={classes.navButton}
          aria-label={t('folderNav.back')}
          disabled={navigationDisabled || !explorer.canGoBack}
          onClick={() => void explorer.goBack()}
        >
          <CaretLeftIcon size={16} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('folderNav.forward')} withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          className={classes.navButton}
          aria-label={t('folderNav.forward')}
          disabled={navigationDisabled || !explorer.canGoForward}
          onClick={() => void explorer.goForward()}
        >
          <CaretRightIcon size={16} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('folderNav.up')} withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          className={classes.navButton}
          aria-label={t('folderNav.up')}
          disabled={navigationDisabled || explorer.path === null}
          onClick={() => void explorer.goUp()}
        >
          <CaretUpIcon size={16} />
        </ActionIcon>
      </Tooltip>

      <div className={classes.crumbs} role="group" aria-label={t('folderNav.navigation')}>
        {explorer.breadcrumbs.length === 0 ? (
          <Text size="sm" c="dimmed" className={classes.locationHint}>
            {t('folderNav.library')}
          </Text>
        ) : (
          explorer.breadcrumbs.map((crumb, index) => (
            <Fragment key={crumb.path}>
              {index > 0 && <span className={classes.separator} aria-hidden="true">/</span>}
              <button
                type="button"
                className={classes.crumb}
                data-current={index === explorer.breadcrumbs.length - 1 || undefined}
                title={crumb.path}
                aria-current={index === explorer.breadcrumbs.length - 1 || undefined}
                disabled={navigationDisabled}
                onClick={() => void explorer.openPath(crumb.path)}
              >
                {crumb.label}
              </button>
            </Fragment>
          ))
        )}
      </div>

      <Tooltip label={t('folderNav.refresh')} withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          className={classes.navButton}
          aria-label={t('folderNav.refresh')}
          disabled={navigationDisabled || explorer.path === null}
          onClick={() => void explorer.refresh()}
        >
          <ArrowsClockwiseIcon size={15} />
        </ActionIcon>
      </Tooltip>
      <Tooltip label={t('folderNav.chooseFolder')} withArrow>
        <ActionIcon
          variant="subtle"
          size="sm"
          className={classes.navButton}
          aria-label={t('folderNav.chooseFolder')}
          disabled={disabled}
          onClick={onOpenFolder}
        >
          <FolderOpenIcon size={16} />
        </ActionIcon>
      </Tooltip>
    </div>
  )
}
