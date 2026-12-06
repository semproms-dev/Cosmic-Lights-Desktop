import { SegmentedControl, Stack, Switch, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import { UI_SIZE_OPTIONS } from '../../../preferences/preferences'
import type { FocusRing, HighContrast, UiSize } from '../../../preferences/preferences'

export function Accessibility() {
  const { preferences, setReduceMotion, setHighContrast, setFocusRing, setUiSize } = usePreferences()
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" w={260}>
      <Switch
        label={t('settings.reduceMotion')}
        checked={preferences.reduceMotion}
        onChange={event => setReduceMotion(event.currentTarget.checked)}
      />

      <Text size="sm" c="dimmed">{t('settings.highContrast')}</Text>
      <SegmentedControl
        fullWidth
        aria-label={t('settings.highContrast')}
        value={preferences.highContrast}
        onChange={value => setHighContrast(value as HighContrast)}
        data={[
          { value: 'auto', label: t('settings.highContrastAuto') },
          { value: 'on', label: t('settings.highContrastOn') },
          { value: 'off', label: t('settings.highContrastOff') },
        ]}
      />

      <Text size="sm" c="dimmed">{t('settings.focusRing')}</Text>
      <SegmentedControl
        fullWidth
        aria-label={t('settings.focusRing')}
        value={preferences.focusRing}
        onChange={value => setFocusRing(value as FocusRing)}
        data={[
          { value: 'auto', label: t('settings.focusRingAuto') },
          { value: 'always', label: t('settings.focusRingAlways') },
          { value: 'never', label: t('settings.focusRingNever') },
        ]}
      />
      <Text size="sm" c="dimmed">{t('settings.uiSize')}</Text>
      <SegmentedControl
        fullWidth
        aria-label={t('settings.uiSize')}
        value={preferences.uiSize}
        onChange={value => setUiSize(value as UiSize)}
        data={UI_SIZE_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
      />
    </Stack>
  )
}
