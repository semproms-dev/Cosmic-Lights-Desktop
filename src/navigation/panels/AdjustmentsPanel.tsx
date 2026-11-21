import { useState } from 'react'
import {
  Accordion,
  Button,
  Group,
  NumberInput,
  Slider,
  Stack,
  Text,
} from '@mantine/core'
import { useTranslation } from 'react-i18next'

import { BasicAdjustments } from '../../components/sliders/elements/BasicAsjustmants'
import { ColorAdjustments } from '../../components/sliders/elements/ColorAdjustments'
import { CurvesAdjustments } from '../../components/sliders/elements/CurvesAdjustments'
import { DetailsAdjustments } from '../../components/sliders/elements/DetailsAdjustments'
import { EffectsAdjustments } from '../../components/sliders/elements/EffectsAdjustments'

interface SliderSpec {
  key: string
  label: string
  min: number
  max: number
  step?: number
}

const BASIC: SliderSpec[] = [
  { key: 'exposure', label: 'lateralNavBar.exposure', min: -1, max: 1, step: 0.05 },
  { key: 'contrast', label: 'lateralNavBar.contrast', min: -100, max: 100 },
  { key: 'highlights', label: 'lateralNavBar.highlights', min: -100, max: 100 },
  { key: 'shadows', label: 'lateralNavBar.shadows', min: -100, max: 100 },
  { key: 'whites', label: 'lateralNavBar.whites', min: -100, max: 100 },
  { key: 'blacks', label: 'lateralNavBar.blacks', min: -100, max: 100 },
]

// Noise reduction only. The local-contrast rows (clarity, dehaze, texture) are
// store-backed now — see `DetailsAdjustments` — and are rendered from there.
const NOISE: SliderSpec[] = [
  { key: 'colorNoise', label: 'lateralNavBar.colorNoise', min: 0, max: 100 },
  { key: 'luminanceNoise', label: 'lateralNavBar.luminanceNoise', min: 0, max: 100 },
  { key: 'luminanceDetail', label: 'lateralNavBar.luminanceDetail', min: 0, max: 100 },
]

const ALL_SLIDERS = [...BASIC, ...NOISE]
const DEFAULTS = Object.fromEntries([
  ...ALL_SLIDERS.map(({ key }) => [key, 0]),
]) as Record<string, number>

/** Desktop presentation scaffold for the adjustments tool. Values stay local
 * until the image editor state is connected to the Tauri app. */
export function AdjustmentsPanel() {
  const { t } = useTranslation(['common'])
  const [values, setValues] = useState(DEFAULTS)

  const update = (key: string, value: number) => {
    setValues((current) => ({ ...current, [key]: value }))
  }

  const slider = (spec: SliderSpec) => {
    const value = values[spec.key] ?? 0
    return (
      <Stack key={spec.key} gap={4}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Text size="sm" c="dimmed">{t(spec.label)}</Text>
          <NumberInput
            aria-label={t('adjustments.valueLabel', { label: t(spec.label) })}
            size="xs"
            variant="unstyled"
            w={58}
            min={spec.min}
            max={spec.max}
            step={spec.step ?? 1}
            value={value}
            onChange={(next) => {
              if (typeof next === 'number') update(spec.key, Math.min(spec.max, Math.max(spec.min, next)))
            }}
            styles={{ input: { textAlign: 'right', color: 'var(--mantine-color-dimmed)' } }}
          />
        </Group>
        <Slider
          aria-label={t(spec.label)}
          value={value}
          min={spec.min}
          max={spec.max}
          step={spec.step ?? 1}
          onChange={(next) => update(spec.key, next)}
          color="gray"
        />
      </Stack>
    )
  }

  return (
    <Accordion multiple defaultValue={['basic']} className="adjustments-accordion">
      <Accordion.Item  value='basic'>
        <Accordion.Control><Text fw={700}>{t('groups.basic')}</Text></Accordion.Control>
        <Accordion.Panel><BasicAdjustments /></Accordion.Panel>
      </Accordion.Item>
      <Accordion.Item value="color">
        <Accordion.Control><Text fw={700}>{t('groups.color')}</Text></Accordion.Control>
        <Accordion.Panel><ColorAdjustments /></Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="details">
        <Accordion.Control><Text fw={700}>{t('groups.details')}</Text></Accordion.Control>
        <Accordion.Panel>
          <Stack gap="md">
            <DetailsAdjustments />
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={500} size="sm">{t('groups.noise')}</Text>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  disabled
                  title={t('adjustments.autoUnavailable')}
                >
                  {t('adjustments.auto')}
                </Button>
              </Group>
              {NOISE.map((spec) => slider(spec))}
            </Stack>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="effects">
        <Accordion.Control><Text fw={700}>{t('groups.effects')}</Text></Accordion.Control>
        <Accordion.Panel><EffectsAdjustments /></Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="curves">
        <Accordion.Control><Text fw={700}>{t('groups.curves')}</Text></Accordion.Control>
        <Accordion.Panel><CurvesAdjustments /></Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  )
}
