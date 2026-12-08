import { Button, Stack, Tooltip } from '@mantine/core'
import { useTranslation } from 'react-i18next'

import { basicAdjustments } from '../../../editor/adjustments'
import { autoAdjustSliders } from '../../../editor/autoAdjust'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { ControlSlider } from './ControlSlider'

export function BasicAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit, image } = useEditor()

  const canAutoAdjust = image?.histogram != null

  const resetOption = (option: { key: string; defaultValue: number }) => () => {
    setAdjustment(option.key, option.defaultValue)
    commit()
  }

  const applyAutoAdjust = () => {
    if (image?.histogram == null) {
      return
    }

    const auto = autoAdjustSliders(image.histogram)

    for (const [key, value] of Object.entries(auto)) {
      setAdjustment(key, value)
    }

    commit()
  }

  return (
    <Stack gap="md">
      <Tooltip
        label={t('lateralNavBar.noAutoAdjust')}
        disabled={canAutoAdjust}
      >
        <Button
          data-disabled={!canAutoAdjust || undefined}
          aria-disabled={!canAutoAdjust}
          color='gray'
          onClick={applyAutoAdjust}
        >
          {t('lateralNavBar.autoButton')}
        </Button>
      </Tooltip>

      {basicAdjustments.map((option) => (
        <ControlSlider
          key={option.key}
          label={t(`lateralNavBar.${option.key.toLowerCase()}`)}
          description={t(`labels.${option.key.toLowerCase()}`)}
          value={roundAccurate(adjustments[option.key])}
          min={option.min}
          max={option.max}
          step={option.step}
          onChange={(value) => setAdjustment(option.key, value)}
          onChangeEnd={commit}
          onReset={resetOption(option)}
        />
      ))}
    </Stack>
  )
}