import { ActionIcon, Group, Tooltip } from '@mantine/core'
import { Spotlight, spotlight } from '@mantine/spotlight'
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
  const actions: SpotlightActionData[] = [
    {
      id: 'home',
      label: 'Inicio',
      description: 'Volver a la biblioteca',
      leftSection: <HouseIcon size={20} />,
      onClick: () => onAction?.('home'),
    },
    {
      id: 'recent',
      label: 'Carpetas recientes',
      description: 'Ver ubicaciones abiertas recientemente',
      leftSection: <ClockCounterClockwiseIcon size={20} />,
      onClick: () => onAction?.('recent'),
    },
    {
      id: 'pictures',
      label: 'Imágenes',
      description: 'Ir a la colección de imágenes',
      leftSection: <ImagesIcon size={20} />,
      onClick: () => onAction?.('images'),
    },
    {
      id: 'choose-folder',
      label: 'Abrir carpeta…',
      description: 'Elegir una carpeta desde el equipo',
      leftSection: <FolderOpenIcon size={20} />,
      onClick: () => onAction?.('choose-folder'),
    },
  ]

  return (
    <nav className={classes.navbar} aria-label="Navegación de carpetas">
      <Group justify="space-between" w="100%">
        <span className={classes.currentLocation}>
          <FolderOpenIcon size={18} weight="regular" aria-hidden="true" />
          <span>Biblioteca</span>
        </span>
        <Tooltip label="Buscar o abrir una ubicación" withArrow position="top">
          <ActionIcon
            className={classes.searchButton}
            variant="subtle"
            size="lg"
            aria-label="Buscar o abrir una ubicación"
            onClick={() => spotlight.open()}
          >
            <MagnifyingGlassIcon size={20} />
          </ActionIcon>
        </Tooltip>
      </Group>
      <Spotlight
        actions={actions}
        nothingFound="No se encontraron ubicaciones"
        highlightQuery
        searchProps={{
          leftSection: <MagnifyingGlassIcon size={20} />,
          placeholder: 'Buscar carpetas y ubicaciones…',
          'aria-label': 'Buscar carpetas y ubicaciones',
        }}
      />
    </nav>
  )
}
