import { Accordion, Group, Radio, Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'

import {
  GRADING_DEFAULT_LUM,
  GRADING_LUM_RANGE,
  MIXER_DEFAULT,
  MIXER_RANGE,
  colorAdjustement,
  colorMixerAdjustment,
  gradingAdjustement,
} from '../../../editor/adjustments'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { ControlSlider } from './ControlSlider'
import { GradingWheel } from './GradingWheel'

/** Radio value per store value of `template`. */
const TEMPLATE_KEYS = ['color', 'bw', 'sepia'] as const
const TEMPLATE_VALUES: Record<(typeof TEMPLATE_KEYS)[number], number> = { color: 0, bw: 1, sepia: 2 }

/** The three sliders every mixer channel gets. `label` is a translation key. */
const MIXER_ROWS = [
  { key: 'hueKey', label: 'mixHue' },
  { key: 'satKey', label: 'mixSat' },
  { key: 'lumKey', label: 'mixLum' },
] as const

/** Blue <-> yellow and green <-> magenta: the two axes the sliders move along. */
const TEMPERATURE_GRADIENT = 'linear-gradient(to right, #2690f0, #ffffff, #f5c542)'
const TINT_GRADIENT = 'linear-gradient(to right, #00c853, #ffffff, #8e24aa)'

/**
 * The Color section of the Adjustments panel: the classic templates, the white
 * balance and presence sliders, the colour mixer and the colour-grading wheels.
 *
 * Everything here only reads and writes the editor store — the keys come from
 * `adjustments.ts` and the renderer already consumes them, so this component
 * does no colour math of its own. The one exception is the wheel's
 * polar-to-angle conversion, which belongs to the UI by design (see
 * `GradingWheel`).
 */
export function ColorAdjustments() {
  const { t } = useTranslation(['common'])
  const { adjustments, setAdjustment, commit, image } = useEditor()

  /** Click-the-label reset: back to the default, one undo entry. */
  const resetOption = (key: string, defaultValue: number) => () => {
    setAdjustment(key, defaultValue)
    commit()
  }

  /**
   * One store-backed slider row. The owner resolves the label and description
   * because the mixer and grading rows reuse shared keys (`mixHue`, `gradeLum`)
   * that are not the adjustment key's own name.
   */
  const slider = (
    option: { key: string; min: number; max: number; step: number; defaultValue: number },
    label: string,
    description: string,
    trackGradient?: string,
  ) => (
    <ControlSlider
      key={option.key}
      label={label}
      description={description}
      value={roundAccurate(adjustments[option.key])}
      min={option.min}
      max={option.max}
      step={option.step}
      onChange={(value) => setAdjustment(option.key, value)}
      onChangeEnd={commit}
      onReset={resetOption(option.key, option.defaultValue)}
      trackGradient={trackGradient}
    />
  )

  return (
    <Stack gap="lg">
      <Radio.Group
        label={t('templates.title')}
        disabled={image === null}
        value={TEMPLATE_KEYS[adjustments.template] ?? 'color'}
        onChange={(next) => {
          setAdjustment('template', TEMPLATE_VALUES[next as (typeof TEMPLATE_KEYS)[number]])
          commit()
        }}
      >
        <Group mt="xs">
          {TEMPLATE_KEYS.map((key) => (
            <Radio key={key} value={key} label={t(`templates.${key}`)} />
          ))}
        </Group>
      </Radio.Group>

      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('groups.whiteBalance')}</Text>
        {colorAdjustement
          .filter((option) => option.group === 'whiteBalance')
          .map((option) =>
            slider(
              option,
              t(`lateralNavBar.${option.key}`),
              t(`labels.${option.key}`),
              option.key === 'temperature' ? TEMPERATURE_GRADIENT : TINT_GRADIENT,
            ))}
      </Stack>

      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('groups.presence')}</Text>
        {colorAdjustement
          .filter((option) => option.group === 'presence')
          .map((option) => slider(option, t(`lateralNavBar.${option.key}`), t(`labels.${option.key}`)))}
      </Stack>

      <Accordion variant="contained">
        <Accordion.Item value="mixer">
          <Accordion.Control>{t('lateralNavBar.colorMixer')}</Accordion.Control>
          <Accordion.Panel>
            <Stack gap="md">
              {colorMixerAdjustment.map((channel) => (
                <Stack key={channel.key} gap="xs">
                  <Text size="sm" fw={500}>{t(`lateralNavBar.${channel.key}`)}</Text>
                  {MIXER_ROWS.map((row) =>
                    slider(
                      {
                        key: channel[row.key],
                        min: -MIXER_RANGE,
                        max: MIXER_RANGE,
                        step: 1,
                        defaultValue: MIXER_DEFAULT,
                      },
                      t(`lateralNavBar.${row.label}`),
                      t(`labels.${row.label}`),
                    ))}
                </Stack>
              ))}
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>

      <Stack gap="xs">
        <Text size="sm" fw={500}>{t('lateralNavBar.colorGrading')}</Text>
        {gradingAdjustement.map((zone) => (
          <Stack key={zone.key} gap="xs">
            <Group justify="center">
              <GradingWheel
                aria-label={t(`lateralNavBar.${zone.key}`)}
                hue={adjustments[zone.hueKey]}
                saturation={adjustments[zone.satKey]}
                onChange={(hue, saturation) => {
                  setAdjustment(zone.hueKey, hue)
                  setAdjustment(zone.satKey, saturation)
                }}
                onChangeEnd={commit}
              />
            </Group>
            {slider(
              {
                key: zone.lumKey,
                min: -GRADING_LUM_RANGE,
                max: GRADING_LUM_RANGE,
                step: 1,
                defaultValue: GRADING_DEFAULT_LUM,
              },
              t('lateralNavBar.gradeLum'),
              t('labels.gradeLum'),
            )}
          </Stack>
        ))}
      </Stack>
    </Stack>
  )
}
