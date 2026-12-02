import { Select, Stack } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import type { LanguageCode } from '../../../preferences/preferences'

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Castellano' },
  { value: 'ca', label: 'Català' },
]

export function Language() {
  const { preferences, setLanguage } = usePreferences()
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" w={260}>
      <Select
        label={t('settings.language')}
        data={LANGUAGES}
        value={preferences.language}
        onChange={value => value && setLanguage(value as LanguageCode)}
        allowDeselect={false}
      />
    </Stack>
  )
}
