import { Select, Stack } from '@mantine/core'
import { useTranslation } from 'react-i18next'

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'es', label: 'Castellano' },
]

export type LanguageCode = 'en' | 'es'

export function Language() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" w={260}>
      <Select
        label={t('settings.language')}
        data={LANGUAGES}
        defaultValue="es"
        allowDeselect={false}
      />
    </Stack>
  )
}