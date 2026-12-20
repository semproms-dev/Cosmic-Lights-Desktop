import { Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'

import { detailsAdjustement } from '../../../editor/adjustments'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { AdjustmentSlider } from './AdjustmentSlider'

/**
 * The Details section's local-contrast controls: clarity, dehaze and texture.
 *
 * Like {@link BasicAdjustments} and `ColorAdjustments`, this only reads and
 * writes the editor store — the keys come from `detailsAdjustement` and the
 * renderer already consumes them (`uClarity`/`uDehaze`/`uTexture`), so the
 * component does no maths of its own. The noise-reduction rows live in
 * {@link NoiseAdjustments}, below — same store, same control, separate group.
 */
export function DetailsAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit } = useEditor()

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>{t('groups.localContrast')}</Text>
      {detailsAdjustement
        .filter((option) => option.group === 'localContrast')
        .map((option) => (
          <AdjustmentSlider
            key={option.key}
            label={t(`lateralNavBar.${option.key}`)}
            description={t(`labels.${option.key}`)}
            value={roundAccurate(adjustments[option.key])}
            min={option.min}
            max={option.max}
            step={option.step}
            adjustmentKey={option.key}
            defaultValue={option.defaultValue}
            setAdjustment={setAdjustment}
            commit={commit}
          />
        ))}
    </Stack>
  )
}

/**
 * The noise-reduction rows: the three sliders that drive the denoiser.
 *
 * They used to live as local `useState` in `AdjustmentsPanel`, so dragging one
 * moved its readout but never reached the editor store — the canvas, undo
 * history, presets and export all kept the old value. Keep them here, beside
 * the other store-backed detail rows, with the same `AdjustmentSlider` wiring.
 * The auto-denoise button is not an adjustment: it stays in the panel.
 */
export function NoiseAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit } = useEditor()

  return (
    <Stack gap="xs">
      {detailsAdjustement
        .filter((option) => option.group === 'noise' && option.type === 'slider')
        .map((option) => (
          <AdjustmentSlider
            key={option.key}
            label={t(`lateralNavBar.${option.key}`)}
            description={t(`labels.${option.key}`)}
            value={roundAccurate(adjustments[option.key])}
            min={option.min}
            max={option.max}
            step={option.step}
            adjustmentKey={option.key}
            defaultValue={option.defaultValue}
            setAdjustment={setAdjustment}
            commit={commit}
          />
        ))}
    </Stack>
  )
}
