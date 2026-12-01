import { Box, Group, NumberInput, Radio, Select, Stack, Switch, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../../../preferences/preferences'
import type { Appearance, NavBarPosition, PanelPosition, ThemePresetId } from '../../../preferences/preferences'
import { THEME_PRESETS } from '../../../preferences/themePresets'

export function General({ compact = false }: { compact?: boolean }) {
  const {
    preferences,
    setPanelPosition,
    setExplorerPosition,
    setAppearance,
    setTheme,
    setFontSize,
    setHelpers,
    setMenuPosition,
    setNavBarPosition,
  } = usePreferences()
  const { t } = useTranslation(['common'])

  const applyAppearence = (appearance: Appearance) => {
    setAppearance(appearance);

    if(appearance === 'gray') {
      document.documentElement.setAttribute('data-appearance', 'gray');
    } else {
      document.documentElement.removeAttribute('data-appearance');
    }
  }

  return (
    <Stack gap="md" w={260}>
      {!compact && (
        <>
          <Radio.Group
            value={preferences.panelPosition}
            onChange={value => value && setPanelPosition(value as PanelPosition)}
            name="panelPosition"
            label={t('settings.panelPosition')}
            mt="xs"
          >
            <Group mt="xs">
              <Radio value="left" label={t('settings.left')} />
              <Radio value="right" label={t('settings.right')} />
            </Group>
          </Radio.Group>

          <Radio.Group
            value={preferences.explorerPosition}
            onChange={value => value && setExplorerPosition(value as PanelPosition)}
            name="explorerPosition"
            label={t('settings.explorerPosition')}
            mt="xs"
          >
            <Group mt="xs">
              <Radio value="left" label={t('settings.left')} />
              <Radio value="right" label={t('settings.right')} />
            </Group>
          </Radio.Group>

          <Radio.Group
            value={preferences.menuPosition}
            onChange={value => value && setMenuPosition(value as PanelPosition)}
            name="menuPosition"
            label={t('settings.menuPosition')}
            mt="xs"
          >
            <Group mt="xs">
              <Radio value="left" label={t('settings.left')} />
              <Radio value="right" label={t('settings.right')} />
            </Group>
          </Radio.Group>

          <Radio.Group
            value={preferences.navBarPosition}
            onChange={value => value && setNavBarPosition(value as NavBarPosition)}
            name="navBarPosition"
            label={t('settings.navBarPosition')}
            mt="xs"
          >
            <Group mt="xs">
              <Radio value="top" label={t('settings.top')} />
              <Radio value="bottom" label={t('settings.bottom')} />
            </Group>
          </Radio.Group>
        </>
      )}

      <Radio.Group
        value={preferences.appearance}
        onChange={value => value && applyAppearence(value as Appearance)}
        name="appearance"
        label={t('settings.appearance')}
        mt="xs"
      >
        <Group mt="xs" wrap="wrap">
          <Radio value="light" label={t('settings.appearanceLight')} />
          <Radio value="gray" label={t('settings.appearanceGray')} />
          <Radio value="dark" label={t('settings.appearanceDark')} />
          <Radio value="auto" label={t('settings.appearanceAuto')} />
        </Group>
      </Radio.Group>

      <Select
        data={THEME_PRESETS.map(({ id, labelKey }) => ({ value: id, label: t(labelKey) }))}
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
        label={t('settings.theme')}
        mt="xs"
      />

      {!compact && (
        <Switch
          label={t('settings.helpers')}
          checked={preferences.helper}
          onChange={event => setHelpers(event.currentTarget.checked)}
        />
      )}

      <NumberInput
        label={t('settings.font')}
        value={preferences.fontSize}
        onChange={value => typeof value === 'number' && setFontSize(value)}
        min={MIN_FONT_SIZE}
        max={MAX_FONT_SIZE}
        clampBehavior="strict"
      />
    </Stack>
  )
}
