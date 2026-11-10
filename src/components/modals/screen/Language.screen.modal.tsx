import { Select, Stack } from '@mantine/core'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import type { LanguageCode } from '../../../preferences/preferences'

const LANGUAGES = [
  { value: 'ca', label: 'Català' },
  { value: 'de', label: 'Deutsch' },
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Castellano' },
  { value: 'eu', label: 'Euskara' },
  { value: 'fr', label: 'Français' },
  { value: 'gl', label: 'Galego' },
  { value: 'it', label: 'Italiano' },
]

export function Language() {
  const { preferences, setLanguage } = usePreferences()

  return (
    <Stack gap="md" w={260}>
      <Select
        label="Idioma"
        data={LANGUAGES}
        value={preferences.language}
        onChange={value => value && setLanguage(value as LanguageCode)}
        allowDeselect={false}
      />
    </Stack>
  )
}
