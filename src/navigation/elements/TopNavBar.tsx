import { ActionIcon, Group, Menu, Tooltip } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconCamera,
  IconFile,
  IconFolderOpen,
  IconHelp,
  IconInfoCircle,
  IconLogout,
  IconMaximize,
  IconMaximizeOff,
  IconRestore,
  IconSettings,
  IconViewfinder,
  IconViewfinderOff,
  TablerIcon,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditorStatus } from '../../editor/editorContext'
import classes from '../styles/TopNavBar.module.css'
import type { PhotoLibrary } from '../../editor/usePhotoLibrary'

interface TopNavBarProps {
  onOpenImage: () => void
  onOpenSettings: () => void
  onOpenAbout: () => void
  fullScreen: boolean
  onToggleFullScreen: () => void
  menuPosition: 'left' | 'right'
  navBarPosition: 'top' | 'bottom'
  photoLibrary: PhotoLibrary
  styleOrder?: number
  disabled?: boolean
}

export function TopNavBar({
  onOpenImage,
  onOpenSettings,
  onOpenAbout,
  fullScreen,
  onToggleFullScreen,
  menuPosition,
  photoLibrary,
  styleOrder = 0,
  disabled = false,
}: TopNavBarProps) {
  const { t } = useTranslation(['common'])
  const { isDenoising, image, imageDirty, showOriginal, setShowOriginal, openResetDialog, undo, redo, canUndo, canRedo, clearImage, openWelcome, openUserGuide, openImportPictures } =
    useEditorStatus();
  const [confirmOpened, { open: openConfirm, close: closeConfirm }] = useDisclosure(false);
  const confirmWindow = () => {
    openConfirm()
  }

  const openModalHelp = () => {
    openUserGuide()
  }

  const handleConfirmClose = () => {
    openWelcome()
    clearImage()
  }

  const importWindow = () => {
    openImportPictures();
  }

  interface MenuItem {
    label: string,
    icon: TablerIcon,
    onClick?: () => void,
    disabled: boolean
  }

  const items = [
    {
      label: fullScreen ? t('topNav.exitFullScreen') : t('topNav.fullScreen'),
      icon: fullScreen ? IconMaximizeOff : IconMaximize,
      onClick: onToggleFullScreen,
      disabled: image === null || isDenoising,
    },
    {
      label: showOriginal ? t('topNav.showEdited') : t('topNav.showOriginal'),
      icon: showOriginal ? IconViewfinderOff : IconViewfinder,
      onClick: () => setShowOriginal(!showOriginal),
      disabled: image === null || !imageDirty || isDenoising,
    },
    {
      label: t('topNav.undoAll'),
      icon: IconRestore,
      onClick: openResetDialog,
      disabled: !canUndo || isDenoising,
    },
    {
      label: t('topNav.undo'),
      icon: IconArrowBackUp,
      onClick: undo,
      disabled: !canUndo || isDenoising,
    },
    {
      label: t('topNav.redo'),
      icon: IconArrowForwardUp,
      onClick: redo,
      disabled: !canRedo || isDenoising,
    },
    {
      label: t('topNav.settings'),
      icon: IconSettings,
      onClick: onOpenSettings,
      disabled: isDenoising,
    },
    {
      label: t('topNav.about'),
      icon: IconInfoCircle,
      onClick: onOpenAbout,
      disabled: isDenoising,
    },
    {
      label: t('topNavbar.userGuide'),
      icon: IconHelp,
      disabled: false,
      onClick: openModalHelp
    },
    {
      label: t('topNav.close'),
      icon: IconLogout,
      disabled: false,
      onClick: confirmWindow
    }
  ]

  const menuItems = [
    {
      label: t('topNav.openFile'),
      icon: IconFile,
      disabled: isDenoising,
      onClick: onOpenImage
    },
    {
      label: t('topNav.openFolder'),
      icon: IconFolderOpen,
      disabled: isDenoising,
      onClick: () => void photoLibrary.runAction('choose-folder')
    },
    {
      label: t('topNav.importFromCamera'),
      icon: IconFile,
      disabled: isDenoising,
      onClick: onOpenImage
    },
  ]

  return (
    <>
      <nav
        className={classes.navbar}
        aria-label={t('nav.mainToolbar')}
        aria-busy={disabled}
        inert={disabled}
        style={{ order: styleOrder }}
      >
        <Group gap="xs" w="100%" justify={menuPosition === 'right' ? 'flex-end' : 'flex-start'}>
          <Menu>
            <Menu.Target>
              <Tooltip key={'File'} label={t('topNav.file')} withArrow position="bottom">
                <IconFolderOpen size="1.5rem" stroke={1.5} style={ { cursor : 'pointer' }}/>
              </Tooltip>
            </Menu.Target>

            <Menu.Dropdown>
              {/*menuItems.map(({label, icon: Icon, disabled: itemDisabled, onClick}) => {
                <Menu.Item onClick={onClick}>

                </Menu.Item>
              })*/}
              <Menu.Item onClick={onOpenImage}>
                <Group>
                  <IconFile />
                  {t('topNav.openFile')}
                </Group>
              </Menu.Item>
              <Menu.Item onClick={() => void photoLibrary.runAction('choose-folder')}>
                <Group>
                  <IconFolderOpen />
                  {t('topNav.openFolder')}
                </Group>
              </Menu.Item>
              <Menu.Item onClick={importWindow}>
                <Group>
                  <IconCamera />
                  {t('topNav.importFromCamera')}
                </Group>
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          {items.map(({ label, icon: Icon, onClick, disabled: itemDisabled }) => (
            <Tooltip key={label} label={label} withArrow position="bottom">
              <ActionIcon
                className={classes.action}
                size="lg"
                variant="subtle"
                aria-label={label}
                type="button"
                onClick={onClick}
                disabled={disabled || itemDisabled}
              >
                <Icon size="1.5rem" stroke={1.5} />
              </ActionIcon>
            </Tooltip>
          ))}
        </Group>
      </nav>
      <ConfirmDialog
        opened={confirmOpened}
        onClose={closeConfirm}
        onConfirm={handleConfirmClose}
        title={t('confirm.closeTitle')}
        message={t('confirm.closeMessage')}
        confirmLabel={t('confirm.discard')}
        cancelLabel={t('confirm.cancel')}
        confirmColor="red"
      />
    </>
  )
}
