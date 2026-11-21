import { ActionIcon, Group, Tooltip } from '@mantine/core'
import { Spotlight, spotlight } from '@mantine/spotlight'
import { useTranslation } from 'react-i18next'
import type { SpotlightActionData } from '@mantine/spotlight'
import {
  ClockCounterClockwiseIcon,
  FolderOpenIcon,
  HouseIcon,
  MagnifyingGlassIcon,
  ImagesIcon,
} from '@phosphor-icons/react'
import classes from '../styles/FolderNavBar.module.css'

export type FolderNavAction = 'home' | 'recent' | 'images' | 'choose-folder'

interface FolderNavBarProps {
  /** Hooks for connecting the commands to app navigation and native dialogs. */
  onAction?: (action: FolderNavAction) => void
}

export function FolderNavBar({ onAction }: FolderNavBarProps) {
  const { t } = useTranslation(['common'])
  const actions: SpotlightActionData[] = [
    {
      id: 'home',
      label: t('folderNav.home'),
      description: t('folderNav.homeDesc'),
      leftSection: <HouseIcon size={20} />,
      onClick: () => onAction?.('home'),
    },
    {
      id: 'recent',
      label: t('folderNav.recent'),
      description: t('folderNav.recentDesc'),
      leftSection: <ClockCounterClockwiseIcon size={20} />,
      onClick: () => onAction?.('recent'),
    },
    {
      id: 'pictures',
      label: t('folderNav.images'),
      description: t('folderNav.imagesDesc'),
      leftSection: <ImagesIcon size={20} />,
      onClick: () => onAction?.('images'),
    },
    {
      id: 'choose-folder',
      label: t('folderNav.chooseFolder'),
      description: t('folderNav.chooseFolderDesc'),
      leftSection: <FolderOpenIcon size={20} />,
      onClick: () => onAction?.('choose-folder'),
    },
  ]

  return (
    <nav className={classes.navbar} aria-label={t('folderNav.navigation')}>
      <Group justify="space-between" w="100%">
        <span className={classes.currentLocation}>
          <FolderOpenIcon size={18} weight="regular" aria-hidden="true" />
          <span>{t('folderNav.library')}</span>
        </span>
        <Tooltip label={t('folderNav.searchLocation')} withArrow position="top">
          <ActionIcon
            className={classes.searchButton}
            variant="subtle"
            size="lg"
            aria-label={t('folderNav.searchLocation')}
            onClick={() => spotlight.open()}
          >
            <MagnifyingGlassIcon size={20} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <Spotlight
        actions={actions}
        nothingFound={t('folderNav.nothingFound')}
        highlightQuery
        searchProps={{
          leftSection: <MagnifyingGlassIcon size={20} />,
          placeholder: t('folderNav.searchPlaceholder'),
          'aria-label': t('folderNav.search'),
        }}
      />
    </nav>
  )
}
