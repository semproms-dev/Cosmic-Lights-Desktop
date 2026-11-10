import { Stack, Tooltip, UnstyledButton } from '@mantine/core'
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
  { key: 'info', label: 'Información', icon: IconInfoCircle },
  { key: 'adjustments', label: 'Ajustes', icon: IconAdjustments },
  { key: 'masks', label: 'Máscaras', icon: IconMask },
  { key: 'crop', label: 'Recorte', icon: IconCrop },
  { key: 'shortcuts', label: 'Atajos', icon: IconKeyboard },
  { key: 'presets', label: 'Preajustes', icon: IconGift },
  { key: 'export', label: 'Exportar', icon: IconFileExport },
] as const

export type ToolKey = (typeof tools)[number]['key']

interface LateralNavBarProps {
  active: ToolKey
  onChange: (key: ToolKey) => void
  position: 'left' | 'right'
}

export function LateralNavBar({ active, onChange, position }: LateralNavBarProps) {
  return (
    <nav
      className={`${classes.sidebar} ${position === 'left' ? classes.sidebarLeft : ''}`}
      aria-label="Herramientas de edición"
      style={{ order: position === 'left' ? -1 : 1 }}
    >
      <Stack gap="xs" align="center">
        {tools.map(({ key, label, icon: Icon }) => (
          <Tooltip key={key} label={label} position="left" withArrow>
            <UnstyledButton
              className={classes.toolLink}
              data-active={key === active || undefined}
              aria-label={label}
              aria-pressed={key === active}
              onClick={() => onChange(key)}
            >
              <Icon size="1.375rem" stroke={1.5} />
            </UnstyledButton>
          </Tooltip>
        ))}
      </Stack>
    </nav>
  )
}
