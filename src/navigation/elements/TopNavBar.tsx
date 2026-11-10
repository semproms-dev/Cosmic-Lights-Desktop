import { ActionIcon, Group, Tooltip } from '@mantine/core'
import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconFolderOpen,
  IconFolderSearch,
  IconInfoCircle,
  IconMaximize,
  IconRestore,
  IconSettings,
  IconViewfinder,
} from '@tabler/icons-react'
import classes from '../styles/TopNavBar.module.css'

interface TopNavBarProps {
  onOpenImage: () => void
  onOpenSettings: () => void
  menuPosition: 'left' | 'right'
  navBarPosition: 'top' | 'bottom'
}

export function TopNavBar({ onOpenImage, onOpenSettings, menuPosition, navBarPosition }: TopNavBarProps) {
  const items = [
    { label: 'Abrir imagen', icon: IconFolderOpen, onClick: onOpenImage },
    { label: 'Explorar carpeta', icon: IconFolderSearch, onClick: undefined },
    { label: 'Pantalla completa', icon: IconMaximize, onClick: undefined },
    { label: 'Mostrar original', icon: IconViewfinder, onClick: undefined },
    { label: 'Restablecer ajustes', icon: IconRestore, onClick: undefined },
    { label: 'Deshacer', icon: IconArrowBackUp, onClick: undefined },
    { label: 'Rehacer', icon: IconArrowForwardUp, onClick: undefined },
    { label: 'Ajustes', icon: IconSettings, onClick: onOpenSettings },
    {
      label: 'Acerca de CosmicLights',
      icon: IconInfoCircle,
      onClick: undefined,
    },
  ] as const

  return (
    <nav
      className={classes.navbar}
      aria-label="Barra principal"
      style={{ order: navBarPosition === 'bottom' ? 2 : 0 }}
    >
      <Group gap="xs" w="100%" justify={menuPosition === 'right' ? 'flex-end' : 'flex-start'}>
        {items.map(({ label, icon: Icon, onClick }) => (
          <Tooltip key={label} label={label} withArrow position="bottom">
            <ActionIcon
              className={classes.action}
              size="lg"
              variant="subtle"
              aria-label={label}
              type="button"
              onClick={onClick}
            >
              <Icon size="1.5rem" stroke={1.5} />
            </ActionIcon>
          </Tooltip>
        ))}
      </Group>
    </nav>
  )
}
