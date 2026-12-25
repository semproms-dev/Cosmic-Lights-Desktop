import { Box, Fieldset, Group, NumberInput, Select, Stack, Switch, Text, Tooltip } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import { APPEARANCE_OPTIONS, MAX_FONT_SIZE, MIN_FONT_SIZE, PANEL_POSITION_OPTIONS } from '../../../preferences/preferences'
import type { Appearance, NavBarPosition, PanelPosition, ThemePresetId } from '../../../preferences/preferences'
import { THEME_PRESETS } from '../../../preferences/themePresets'
import classes from './General.screen.modal.module.css';
import type { LanguageCode } from '../../../preferences/preferences'
import { LANGUAGES } from '../../../utils'
import { IconCloudQuestion } from '@tabler/icons-react'


export function General({ compact = false }: { compact?: boolean }) {
  const {
    preferences,
    setPanelPosition,
    setExplorerPosition,
    setLateralMenuPosition,
    setAppearance,
    setTheme,
    setFontSize,
    setHelpers,
    setHistogram,
    setNavBarPosition,
    setCarouselPosition,
    setLanguage,
    setOverExposure,
    setSubExposure,
    setAdvancedMenuPosition
  } = usePreferences()
  const { t } = useTranslation(['common'])

  const applyAppearance = (appearance: Appearance) => {
    // PreferencesProvider synchronizes the appearance across the whole app.
    setAppearance(appearance)
  }

  return (
    <Stack gap="sm" w="100%" className={classes.sections}>
      {!compact && (
        <Group className={classes.row} align="flex-start" gap="xl" wrap="nowrap">
          <Fieldset legend={t('settings.position')} className={classes.settingsFieldset} styles={{ legend: { fontSize: 'var(--mantine-font-size-lg)', fontWeight: 700 } }}>
              <Group className={classes.group}>
                <Text size="sm" fw={600} className={classes.text}>{t('settings.adjustmentPanelPosition')}</Text>
                <Select
                  value={preferences.panelPosition}
                  onChange={value => value && setPanelPosition(value as PanelPosition)}
                  name="panelPosition"
                  data={PANEL_POSITION_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
                  w={140}
                  allowDeselect={false}
                />
              </Group>
              <Group className={classes.group}>
                <Text size="sm" fw={600} className={classes.text}>{t('settings.explorerPosition')}</Text>
                <Select
                  value={preferences.explorerPosition}
                  onChange={value => value && setExplorerPosition(value as PanelPosition)}
                  data={PANEL_POSITION_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
                  w={140}
                  allowDeselect={false}
                />
              </Group>
              <Group className={classes.group}>
                <Text size="sm" fw={600} className={classes.text}>{t('settings.lateralMenuPosition')}</Text>
                <Select value={preferences.lateralMenuPosition} onChange={value => value && setLateralMenuPosition(value as PanelPosition)} data={PANEL_POSITION_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} w={140} allowDeselect={false} />
              </Group>
              <Group className={classes.group}>
                <Text size="sm" fw={600} className={classes.text}>{t('settings.optionsMenuPosition')}</Text>
                <Select
                  value={preferences.navBarPosition}
                  onChange={value => value && setNavBarPosition(value as NavBarPosition)}
                  data={[{ value: 'top', label: t('settings.top') }, { value: 'bottom', label: t('settings.bottom') }]}
                  w={140}
                  allowDeselect={false}
                />
              </Group>
              <Group className={classes.group}>
                <Text size="sm" fw={600} className={classes.text}>{t('settings.carouselPosition')}</Text>
                <Select value={preferences.carouselPosition} onChange={value => value && setCarouselPosition(value as NavBarPosition)} data={[{ value: 'top', label: t('settings.top') }, { value: 'bottom', label: t('settings.bottom') }]} w={140} allowDeselect={false} />
              </Group>
              <Group className={classes.group}>
                <Text size='sm' fw={600} className={classes.text}>{t('settings.advancedPanelPosition')}</Text>
                <Select value={preferences.advancedMenuPosition} onChange={value => value && setAdvancedMenuPosition(value as PanelPosition)} data={PANEL_POSITION_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))} w={140} />
              </Group>
            </Fieldset>
        <Fieldset legend={t('settings.help')} className={classes.settingsFieldset} styles={{ legend: { fontSize: 'var(--mantine-font-size-lg)', fontWeight: 700 } } }>
          <Stack>
            <Group>
              <Text size='sm' fw={600} style={{flex:1, minWidth: 0}}>{t('settings.help')}</Text>
              <Switch
                checked={preferences.helper}
                onChange={event => setHelpers(event.currentTarget.checked)}
              />
            </Group>
            <Group>
              <Text size='sm' fw={600} style={{flex:1, minWidth: 0}}>{t('settings.showHistogram')}</Text>
              <Switch
                checked={preferences.histogram}
                onChange={event => setHistogram(event.currentTarget.checked)}
              />
            </Group>
            <Group>
              <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                <Text size='sm' fw={600}>{t('settings.overExposureWarning')}</Text>
                <Tooltip label={t('highlightClipping.hint')} multiline w={300}>
                  <IconCloudQuestion style={{ flexShrink: 0 }} />
                </Tooltip>
              </Group>
              <Switch
                aria-label={t('settings.overExposureWarning')}
                checked={preferences.overExposure}
                onChange={event => setOverExposure(event.currentTarget.checked)}
              />
            </Group>
            <Group>
              <Group gap="xs" wrap="nowrap" style={{ flex: 1, minWidth: 0 }}>
                <Text size='sm' fw={600}>{t('settings.subExposureWarning')}</Text>
                <Tooltip label={t('shadowClipping.hint')} multiline w={300}>
                  <IconCloudQuestion style={{ flexShrink: 0 }} />
                </Tooltip>
              </Group>
              <Switch
                aria-label={t('settings.subExposureWarning')}
                checked={preferences.subExposure}
                onChange={event => setSubExposure(event.currentTarget.checked)}
              />
            </Group>
          </Stack>
        </Fieldset>
        </Group>
      )}
      <Group className={classes.row} align="flex-start" gap="xl" wrap="nowrap">
      <Fieldset legend={t('settings.appearance')} className={classes.settingsFieldset} styles={{ legend: { fontSize: 'var(--mantine-font-size-lg)', fontWeight: 700 } }}>
        <Group className={classes.group}>
        <Text size="sm" fw={600} className={classes.text}>{t('settings.appearance')}</Text>
        <Select
          data={APPEARANCE_OPTIONS.map(({ value, labelKey }) => ({ value, label: t(labelKey) }))}
          value={preferences.appearance}
          onChange={value => value && applyAppearance(value as Appearance)}
          w={140}
          allowDeselect={false}
        />
      </Group>
      <Group className={classes.group}>
        <Text size="sm" fw={600} className={classes.text}>{t('settings.theme')}</Text>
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
        w={140}
        />
      </Group>
          <Group className={classes.group}>
            <Text size="sm" fw={600} className={classes.text}>{t('settings.font')}</Text>
            <NumberInput
              value={preferences.fontSize}
              onChange={value => typeof value === 'number' && setFontSize(value)}
              min={MIN_FONT_SIZE}
              max={MAX_FONT_SIZE}
              clampBehavior="strict"
              w={140}
            />
          </Group>

        </Fieldset>
        {!compact && (
          <Fieldset legend={t('settings.language')} className={classes.settingsFieldset} styles={{ legend: { fontSize: 'var(--mantine-font-size-lg)', fontWeight: 700 } }}>
            <Group className={classes.group}>
              <Text size="sm" fw={600} className={classes.text}>{t('settings.language')}</Text>
              <Select
                data={LANGUAGES}
                value={preferences.language}
                onChange={value => value && setLanguage(value as LanguageCode)}
                w={140}
                allowDeselect={false}
              />
            </Group>
          </Fieldset>
        )}
      </Group>
    </Stack>
  )
}
