import { Indicator, Stack, Tooltip, UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { useEditorStatus } from '../../editor/editorContext'
import {
  IconAdjustments,
  IconCrop,
  IconFileExport,
  IconGift,
  IconInfoCircle,
  IconKeyboard,
  IconMask,
  IconFolderSearch,
  IconTrash,
  IconRestore,
  IconTrashX,
  IconHistory,
} from '@tabler/icons-react'
import classes from '../styles/LateralNavBar.module.css'
import { usePreferences } from '../../preferences/PreferencesProvider'
import { useContextMenu, type ContextMenuItemOptions } from 'mantine-contextmenu'

const tools = [
  { key: 'explorer', icon: IconFolderSearch },
  { key: 'info', icon: IconInfoCircle },
  { key: 'adjustments', icon: IconAdjustments },
  { key: 'masks', icon: IconMask },
  { key: 'crop', icon: IconCrop },
  { key: 'shortcuts', icon: IconKeyboard },
  { key: 'presets', icon: IconGift },
  { key: 'history', icon: IconHistory},
  { key: 'trash', icon: IconTrash},
  { key: 'export', icon: IconFileExport },
] as const

export type ToolKey = (typeof tools)[number]['key']
export type DockToolKey = Extract<ToolKey, 'explorer' | 'history'>
export type PanelToolKey = Exclude<ToolKey, DockToolKey | 'info' | 'trash'>

interface LateralNavBarProps {
  active: PanelToolKey | null
  /** Explorer and History share a dock, independent of the editing tools. */
  dockedPanel: DockToolKey | null
  onChange: (key: ToolKey) => void
  position: 'left' | 'right'
  disabled?: boolean
  onTrashBulkAction: (action: 'restore' | 'delete') => void
}

export function LateralNavBar({ active, dockedPanel, onChange, position, disabled = false, onTrashBulkAction }: LateralNavBarProps) {
  const { t } = useTranslation(['common'])
  const { isDenoising, trashCount } = useEditorStatus();
  const { preferences } = usePreferences();
  const { showContextMenu } = useContextMenu()
  const trashContextMenu: ContextMenuItemOptions[] = [
    {
      key: 'restore-all',
      icon: <IconRestore size="1.25rem" />,
      title: t('trash.restoreAll'),
      disabled: trashCount === 0,
      onClick: () => onTrashBulkAction('restore'),
    },
    {
      key: 'delete-all',
      icon: <IconTrashX size="1.25rem" />,
      title: t('trash.deleteAll'),
      disabled: trashCount === 0,
      onClick: () => onTrashBulkAction('delete'),
    },
  ]

  return (
    <nav
      className={`${classes.sidebar} ${position === 'left' ? classes.sidebarLeft : ''}`}
      aria-label={t('nav.editingTools')}
      style={{ order: position === 'left' ? -1 : 3 }}
    >
      <Stack gap="xs" align="center">
        {tools.map(({ key, icon: Icon }) => {
          const label = t(`nav.${key}`)
          const isActive = key === 'explorer' || key === 'history' ? dockedPanel === key : key === active
          return (
          <Tooltip key={key} label={label} position="left" withArrow>
            <Indicator
              disabled={trashCount === 0 || key !== 'trash'}
              color={preferences.theme}
              offset={12}
              withBorder
              label={trashCount}
              size={15}
            >
              <UnstyledButton
                className={classes.toolLink}
                data-active={isActive || undefined}
                aria-label={label}
                aria-pressed={isActive}
                aria-disabled={disabled || isDenoising}
                disabled={disabled || isDenoising}
                onClick={() => onChange(key)}
                onContextMenu={key === 'trash' ? showContextMenu(trashContextMenu) : undefined}
              >
                <Icon size="1.375rem" stroke={1.5} />
              </UnstyledButton>
            </Indicator>

          </Tooltip>
          )
        })}
      </Stack>
      {/*<img className={classes.logo} src={logoCosmicLights} alt="Cosmic Lights" />*/}
    </nav>
  )
}
