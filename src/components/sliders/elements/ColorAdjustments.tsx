import { Accordion, ActionIcon, Box, Center, Group, SegmentedControl, Stack, Text, Tooltip } from '@mantine/core'
import { IconRefresh } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'

import {
  GRADING_DEFAULT_HUE,
  GRADING_DEFAULT_LUM,
  GRADING_DEFAULT_SAT,
  GRADING_LUM_RANGE,
  MIXER_DEFAULT,
  MIXER_RANGE,
  colorAdjustement,
  colorMixerAdjustment,
  gradingAdjustement,
} from '../../../editor/adjustments'
import { useEditor } from '../../../editor/editorContext'
import { roundAccurate } from '../../../utils'
import { AdjustmentSlider } from './AdjustmentSlider'
import { GradingWheel } from './GradingWheel'

/** Radio value per store value of `template`. */
const TEMPLATE_VALUES = { color: 0, bw: 1, sepia: 2 } as const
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
  const { adjustments, setAdjustment, commit, image, isDenoising } = useEditor()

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
    <AdjustmentSlider
      key={option.key}
      label={label}
      description={description}
      value={roundAccurate(adjustments[option.key])}
      min={option.min}
      max={option.max}
      step={option.step}
      adjustmentKey={option.key}
      defaultValue={option.defaultValue}
      setAdjustment={setAdjustment}
      commit={commit}
      trackGradient={trackGradient}
    />
  )

  const values = [
    { value: 'color', label: t('templates.color'), tooltip: t('templates.colorTooltip') },
    { value: 'bw', label: 'B&W', tooltip: t('templates.bwTooltip') },
    { value: 'sepia', label: t('templates.sepia'), tooltip: t('templates.sepiaTooltip') },
  ]

  const resetMixer = () => {
    if (image === null || isDenoising) return
    for (const channel of colorMixerAdjustment) {
      setAdjustment(channel.hueKey, MIXER_DEFAULT)
      setAdjustment(channel.satKey, MIXER_DEFAULT)
      setAdjustment(channel.lumKey, MIXER_DEFAULT)
    }
    commit()
  }

  const resetGrading = () => {
    if (image === null || isDenoising) return
    for (const zone of gradingAdjustement) {
      setAdjustment(zone.hueKey, GRADING_DEFAULT_HUE)
      setAdjustment(zone.satKey, GRADING_DEFAULT_SAT)
      setAdjustment(zone.lumKey, GRADING_DEFAULT_LUM)
    }
    commit()
  }

  const resetGradingZone = (zone: (typeof gradingAdjustement)[number]) => {
    if (image === null || isDenoising) return
    setAdjustment(zone.hueKey, GRADING_DEFAULT_HUE)
    setAdjustment(zone.satKey, GRADING_DEFAULT_SAT)
    setAdjustment(zone.lumKey, GRADING_DEFAULT_LUM)
    commit()
  }

  return (
    <Stack gap="lg">
      <SegmentedControl
        data={
          values.map((element) => ({
            value: element.value,
            label: (
              <Tooltip label={element.tooltip} openDelay={100}>
                <Center>
                  <Box component='span'>{element.label}</Box>
                </Center>
              </Tooltip>
            )
          }))
        }
        value={
          (Object.entries(TEMPLATE_VALUES).find(([, value]) => value === adjustments.template)?.[0]
            ?? 'color') as keyof typeof TEMPLATE_VALUES
        }
        orientation='horizontal'
        onChange={(next) => {
          setAdjustment('template', TEMPLATE_VALUES[next as keyof typeof TEMPLATE_VALUES])
          commit()
        }}
        >

        </SegmentedControl>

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
              <Group justify="flex-end">
                <Tooltip label={t('lateralNavBar.resetColorMixer')}>
                  <ActionIcon
                    variant="subtle"
                    aria-label={t('lateralNavBar.resetColorMixer')}
                    onClick={resetMixer}
                    disabled={image === null || isDenoising}
                  >
                    <IconRefresh size={16} />
                  </ActionIcon>
                </Tooltip>
              </Group>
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
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Text size="sm" fw={500}>{t('lateralNavBar.colorGrading')}</Text>
          <Tooltip label={t('lateralNavBar.resetColorGrading')}>
            <ActionIcon
              variant="subtle"
              aria-label={t('lateralNavBar.resetColorGrading')}
              onClick={resetGrading}
              disabled={image === null || isDenoising}
            >
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        </Group>
        {gradingAdjustement.map((zone) => (
          <Stack key={zone.key} gap="xs">
            <Group justify="space-between" gap="xs" wrap="nowrap">
              <Text size="sm" c="dimmed">{t(`lateralNavBar.${zone.key}`)}</Text>
              <Tooltip label={t('common.reset')}>
                <ActionIcon
                  variant="subtle"
                  size="sm"
                  aria-label={`${t('common.reset')} ${t(`lateralNavBar.${zone.key}`)}`}
                  onClick={() => resetGradingZone(zone)}
                  disabled={image === null || isDenoising}
                >
                  <IconRefresh size={14} />
                </ActionIcon>
              </Tooltip>
            </Group>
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
