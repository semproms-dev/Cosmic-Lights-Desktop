import { useState } from 'react'
import {
  Accordion,
  Button,
  Group,
  NumberInput,
  SegmentedControl,
  Slider,
  Stack,
  Text,
} from '@mantine/core'

import { BasicAdjustments } from '../../components/sliders/elements/BasicAsjustmants'
import { ColorAdjustments } from '../../components/sliders/elements/ColorAdjustments'

interface SliderSpec {
  key: string
  label: string
  min: number
  max: number
  step?: number
}

const BASIC: SliderSpec[] = [
  { key: 'exposure', label: 'Exposición', min: -1, max: 1, step: 0.05 },
  { key: 'contrast', label: 'Contraste', min: -100, max: 100 },
  { key: 'highlights', label: 'Altas luces', min: -100, max: 100 },
  { key: 'shadows', label: 'Sombras', min: -100, max: 100 },
  { key: 'whites', label: 'Blancos', min: -100, max: 100 },
  { key: 'blacks', label: 'Negros', min: -100, max: 100 },
]

const DETAILS: SliderSpec[] = [
  { key: 'clarity', label: 'Claridad', min: -5, max: 5, step: 0.1 },
  { key: 'dehaze', label: 'Borrar neblina', min: -5, max: 5, step: 0.1 },
  { key: 'texture', label: 'Textura', min: -5, max: 5, step: 0.1 },
  { key: 'colorNoise', label: 'Color', min: 0, max: 100 },
  { key: 'luminanceNoise', label: 'Luminancia', min: 0, max: 100 },
  { key: 'luminanceDetail', label: 'Detalle', min: 0, max: 100 },
]

const EFFECTS: SliderSpec[] = [
  { key: 'vignette', label: 'Viñeta', min: -100, max: 100 },
  { key: 'vignetteMidpoint', label: 'Punto medio', min: 0, max: 100 },
  { key: 'vignetteFeather', label: 'Desvanecer', min: 0, max: 100 },
  { key: 'grain', label: 'Grano', min: 0, max: 100 },
  { key: 'grainSize', label: 'Tamaño', min: 0, max: 100 },
  { key: 'grainRoughness', label: 'Rugosidad', min: 0, max: 100 },
]

const ALL_SLIDERS = [...BASIC, ...DETAILS, ...EFFECTS]
const DEFAULTS = Object.fromEntries([
  ...ALL_SLIDERS.map(({ key }) => [key, key === 'vignetteMidpoint' || key === 'vignetteFeather' || key === 'grainSize' || key === 'grainRoughness' ? 50 : 0]),
]) as Record<string, number>

/** Desktop presentation scaffold for the adjustments tool. Values stay local
 * until the image editor state is connected to the Tauri app. */
export function AdjustmentsPanel() {
  const [values, setValues] = useState(DEFAULTS)
  const [curveChannel, setCurveChannel] = useState('RGB')

  const update = (key: string, value: number) => {
    setValues((current) => ({ ...current, [key]: value }))
  }

  const slider = (spec: SliderSpec) => {
    const value = values[spec.key] ?? 0
    return (
      <Stack key={spec.key} gap={4}>
        <Group justify="space-between" gap="xs" wrap="nowrap">
          <Text size="sm" c="dimmed">{spec.label}</Text>
          <NumberInput
            aria-label={`${spec.label}: valor`}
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
          aria-label={spec.label}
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
      <BasicAdjustments />

      <Accordion.Item value="color">
        <Accordion.Control><Text fw={700}>Color</Text></Accordion.Control>
        <Accordion.Panel><ColorAdjustments /></Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="details">
        <Accordion.Control><Text fw={700}>Detalle</Text></Accordion.Control>
        <Accordion.Panel>
          <Stack gap="md">
            <Stack gap="xs">
              <Text fw={500} size="sm">Contraste local</Text>
              {DETAILS.slice(0, 3).map((spec) => slider(spec))}
            </Stack>
            <Stack gap="xs">
              <Group justify="space-between">
                <Text fw={500} size="sm">Reducción de ruido</Text>
                <Button size="compact-xs" variant="subtle" disabled title="Disponible al conectar el editor de imagen">Auto</Button>
              </Group>
              {DETAILS.slice(3).map((spec) => slider(spec))}
            </Stack>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="effects">
        <Accordion.Control><Text fw={700}>Efectos</Text></Accordion.Control>
        <Accordion.Panel><Stack gap="md">{EFFECTS.map((spec) => slider(spec))}</Stack></Accordion.Panel>
      </Accordion.Item>

      <Accordion.Item value="curves">
        <Accordion.Control><Text fw={700}>Curvas</Text></Accordion.Control>
        <Accordion.Panel>
          <Stack gap="sm">
            <SegmentedControl
              fullWidth
              size="xs"
              value={curveChannel}
              onChange={setCurveChannel}
              data={['RGB', 'Rojo', 'Verde', 'Azul']}
            />
            <svg viewBox="0 0 200 140" role="img" aria-label={`Curva tonal ${curveChannel}`} className="tone-curve">
              <path d="M 12 128 L 188 12" />
            </svg>
            <Text size="xs" c="dimmed" ta="center">La edición de puntos se activará al conectar el motor de imagen.</Text>
          </Stack>
        </Accordion.Panel>
      </Accordion.Item>
    </Accordion>
  )
}
