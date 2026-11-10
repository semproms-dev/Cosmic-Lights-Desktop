import { SegmentedControl, Stack, Switch, Text } from '@mantine/core'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import type { FocusRing, HighContrast } from '../../../preferences/preferences'

export function Accessibility() {
  const { preferences, setReduceMotion, setHighContrast, setFocusRing } = usePreferences()

  return (
    <Stack gap="md" w={260}>
      <Switch
        label="Reducir movimiento"
        checked={preferences.reduceMotion}
        onChange={event => setReduceMotion(event.currentTarget.checked)}
      />

      <Text size="sm" c="dimmed">Contraste alto</Text>
      <SegmentedControl
        fullWidth
        aria-label="Contraste alto"
        value={preferences.highContrast}
        onChange={value => setHighContrast(value as HighContrast)}
        data={[
          { value: 'auto', label: 'Automático' },
          { value: 'on', label: 'Activado' },
          { value: 'off', label: 'Desactivado' },
        ]}
      />

      <Text size="sm" c="dimmed">Indicador de foco</Text>
      <SegmentedControl
        fullWidth
        aria-label="Indicador de foco"
        value={preferences.focusRing}
        onChange={value => setFocusRing(value as FocusRing)}
        data={[
          { value: 'auto', label: 'Automático' },
          { value: 'always', label: 'Siempre' },
          { value: 'never', label: 'Nunca' },
        ]}
      />
    </Stack>
  )
}
