import { Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'

import { detailsAdjustement } from '../../../editor/adjustments'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { ControlSlider } from './ControlSlider'

/**
 * The Details section's local-contrast controls: clarity, dehaze and texture.
 *
 * Like {@link BasicAdjustments} and `ColorAdjustments`, this only reads and
 * writes the editor store — the keys come from `detailsAdjustement` and the
 * renderer already consumes them (`uClarity`/`uDehaze`/`uTexture`), so the
 * component does no maths of its own. The noise-reduction rows are not wired
 * here yet.
 */
export function DetailsAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit } = useEditor()

  const resetOption = (option: { key: string; defaultValue: number }) => () => {
    setAdjustment(option.key, option.defaultValue)
    commit()
  }

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>{t('groups.localContrast')}</Text>
      {detailsAdjustement
        .filter((option) => option.group === 'localContrast')
        .map((option) => (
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
        ))}
    </Stack>
  )
}
