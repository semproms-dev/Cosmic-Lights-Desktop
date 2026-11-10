import { Box, Group, NumberInput, Radio, Select, Stack, Switch, Text } from '@mantine/core'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../../../preferences/preferences'
import type { Appearance, NavBarPosition, PanelPosition, ThemePresetId } from '../../../preferences/preferences'
import { THEME_PRESETS } from '../../../preferences/themePresets'

export function General() {
  const {
    preferences,
    setPanelPosition,
    setAppearance,
    setTheme,
    setFontSize,
    setHelpers,
    setMenuPosition,
    setNavBarPosition,
  } = usePreferences()

  return (
    <Stack gap="md" w={260}>
      <Radio.Group
        value={preferences.panelPosition}
        onChange={value => value && setPanelPosition(value as PanelPosition)}
        name="panelPosition"
        label="Posición del panel"
        mt="xs"
      >
        <Group mt="xs">
          <Radio value="left" label="Izquierda" />
          <Radio value="right" label="Derecha" />
        </Group>
      </Radio.Group>

      <Radio.Group
        value={preferences.menuPosition}
        onChange={value => value && setMenuPosition(value as PanelPosition)}
        name="menuPosition"
        label="Posición de los menús"
        mt="xs"
      >
        <Group mt="xs">
          <Radio value="left" label="Izquierda" />
          <Radio value="right" label="Derecha" />
        </Group>
      </Radio.Group>

      <Radio.Group
        value={preferences.navBarPosition}
        onChange={value => value && setNavBarPosition(value as NavBarPosition)}
        name="navBarPosition"
        label="Posición de la barra de herramientas"
        mt="xs"
      >
        <Group mt="xs">
          <Radio value="top" label="Arriba" />
          <Radio value="bottom" label="Abajo" />
        </Group>
      </Radio.Group>

      <Radio.Group
        value={preferences.appearance}
        onChange={value => value && setAppearance(value as Appearance)}
        name="appearance"
        label="Apariencia"
        mt="xs"
      >
        <Group mt="xs" wrap="wrap">
          <Radio value="light" label="Claro" />
          <Radio value="dark" label="Oscuro" />
          <Radio value="auto" label="Automático" />
        </Group>
      </Radio.Group>

      <Select
        data={THEME_PRESETS.map(({ id, label }) => ({ value: id, label }))}
        renderOption={({ option }) => {
          const preset = THEME_PRESETS.find(theme => theme.id === option.value)
          return (
            <Group gap="sm" wrap="nowrap">
              <Box
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 4,
                  border: '1px solid var(--mantine-color-gray-4)',
                  backgroundColor: `var(--mantine-color-${preset?.color ?? 'pink'}-6)`,
                }}
              />
              <Text>{option.label}</Text>
            </Group>
          )
        }}
        value={preferences.theme}
        onChange={value => value && setTheme(value as ThemePresetId)}
        label="Tema"
        mt="xs"
      />

      <Switch
        label="Activar ayudas"
        checked={preferences.helper}
        onChange={event => setHelpers(event.currentTarget.checked)}
      />

      <NumberInput
        label="Fuente"
        value={preferences.fontSize}
        onChange={value => typeof value === 'number' && setFontSize(value)}
        min={MIN_FONT_SIZE}
        max={MAX_FONT_SIZE}
        clampBehavior="strict"
      />
    </Stack>
  )
}
