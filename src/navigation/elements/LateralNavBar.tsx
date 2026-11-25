import { Stack, Tooltip, UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import logoCosmicLights from '../../assets/CosmicLightsLogo.png'
import { useEditor } from '../../editor/editorContext'
import {
  IconAdjustments,
  IconCrop,
  IconFileExport,
  IconGift,
  IconInfoCircle,
  IconKeyboard,
  IconMask,
} from '@tabler/icons-react'
import classes from '../styles/LateralNavBar.module.css'

const tools = [
  { key: 'info', icon: IconInfoCircle },
  { key: 'adjustments', icon: IconAdjustments },
  { key: 'masks', icon: IconMask },
  { key: 'crop', icon: IconCrop },
  { key: 'shortcuts', icon: IconKeyboard },
  { key: 'presets', icon: IconGift },
  { key: 'export', icon: IconFileExport },
] as const

export type ToolKey = (typeof tools)[number]['key']

interface LateralNavBarProps {
  active: ToolKey
  onChange: (key: ToolKey) => void
  position: 'left' | 'right'
  disabled?: boolean
}

export function LateralNavBar({ active, onChange, position, disabled = false }: LateralNavBarProps) {
  const { t } = useTranslation(['common'])
  const { isDenoising } = useEditor()

  return (
    <nav
      className={`${classes.sidebar} ${position === 'left' ? classes.sidebarLeft : ''}`}
      aria-label={t('nav.editingTools')}
      style={{ order: position === 'left' ? -1 : 1 }}
    >
      <Stack gap="xs" align="center">
        {tools.map(({ key, icon: Icon }) => {
          const label = t(`nav.${key}`)
          return (
          <Tooltip key={key} label={label} position="left" withArrow>
            <UnstyledButton
              className={classes.toolLink}
              data-active={key === active || undefined}
              aria-label={label}
              aria-pressed={key === active}
              aria-disabled={disabled || isDenoising}
              disabled={disabled || isDenoising}
              onClick={() => onChange(key)}
            >
              <Icon size="1.375rem" stroke={1.5} />
            </UnstyledButton>
          </Tooltip>
          )
        })}
      </Stack>
      {/*<img className={classes.logo} src={logoCosmicLights} alt="Cosmic Lights" />*/}
    </nav>
  )
}
