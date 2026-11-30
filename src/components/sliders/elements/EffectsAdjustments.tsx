import { Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'

import { effectsAdjustement } from '../../../editor/adjustments'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { ControlSlider } from './ControlSlider'

export function EffectsAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit } = useEditor()

  const resetOption = (option: { key: string; defaultValue: number }) => () => {
    setAdjustment(option.key, option.defaultValue)
    commit()
  }

  const vignette = effectsAdjustement.filter((option) => option.key.startsWith('vignette'))
  const grain = effectsAdjustement.filter((option) => option.key.startsWith('grain'))

  const renderOption = (option: (typeof effectsAdjustement)[number]) => (
    <ControlSlider
      key={option.key}
      label={t(`lateralNavBar.${option.key}`)}
      description={t(`labels.${option.key}`)}
      value={roundAccurate(adjustments[option.key])}
      min={option.min}
      max={option.max}
      step={option.step}
      onChange={(value) => setAdjustment(option.key, value)}
      onChangeEnd={commit}
      onReset={resetOption(option)}
    />
  )

  return (
    <Stack gap="md">
      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('lateralNavBar.vignette')}</Text>
        {vignette.map(renderOption)}
      </Stack>
      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('lateralNavBar.grain')}</Text>
        {grain.map(renderOption)}
      </Stack>
    </Stack>
  )
}
