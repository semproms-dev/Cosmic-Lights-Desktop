import { useEffect, useState } from 'react'
import {
  Accordion,
  Badge,
  Button,
  Group,
  Modal,
  NumberInput,
  Progress,
  Slider,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'
import { useTranslation } from 'react-i18next'
import ReactCompareImage from 'react-compare-image'
import { useEditor } from '../../editor/editorContext'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'

import { BasicAdjustments } from '../../components/sliders/elements/BasicAsjustmants'
import { ColorAdjustments } from '../../components/sliders/elements/ColorAdjustments'
import { CurvesAdjustments } from '../../components/sliders/elements/CurvesAdjustments'
import { DetailsAdjustments } from '../../components/sliders/elements/DetailsAdjustments'
import { EffectsAdjustments } from '../../components/sliders/elements/EffectsAdjustments'

type DenoiseState = 'idle' | 'running' | 'done' | 'cancelled' | 'error'

const DENOISE_BADGE_COLOR: Record<DenoiseState, string> = {
  idle: 'gray',
  running: 'blue',
  done: 'green',
  cancelled: 'orange',
  error: 'red',
}

const DENOISE_LABEL_KEY: Record<DenoiseState, string> = {
  idle: 'adjustments.denoiseIdle',
  running: 'adjustments.denoiseRunning',
  done: 'adjustments.denoiseDone',
  cancelled: 'adjustments.denoiseCancelled',
  error: 'adjustments.denoiseError',
}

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
  const {
    image,
    imageStatus,
    denoiseImage,
    cancelDenoise,
    isDenoising,
    denoiseComparison,
    denoiseComparisonOpen,
    openDenoiseComparison,
    closeDenoiseComparison,
  } = useEditor()
  const [denoiseState, setDenoiseState] = useState<DenoiseState>('idle')
  const [denoiseProgress, setDenoiseProgress] = useState(0)
  const [denoiseConfirmOpen, setDenoiseConfirmOpen] = useState(false)
  const [values, setValues] = useState(DEFAULTS)
  const isRaw = image?.source === 'raw';

  // Una foto nueva no hereda el estado del denoise anterior.
  useEffect(() => {
    setDenoiseState('idle')
    setDenoiseProgress(0)
    setDenoiseConfirmOpen(false)
  }, [image])

  const isAvailableDenoising = () => {
    return !image 
      || denoiseState === 'running' 
      || imageStatus === 'loading' 
      || image.denoised 
      || !isRaw;
  }

  const denoiseHintKey = !isRaw
    ? 'adjustments.onlyRawCanDenoise'
    : image?.denoised
      ? 'adjustments.alreadyDenoised'
      : 'adjustments.autoNative'

  const handleDenoise = async () => {
    if (!isRaw || denoiseState === 'running') return
    setDenoiseProgress(0)
    setDenoiseState('running')
    const result = await denoiseImage(setDenoiseProgress)
    setDenoiseState(result)
  }

  const confirmDenoise = () => {
    setDenoiseConfirmOpen(false)
    void handleDenoise()
  }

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
            disabled={isDenoising}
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
          disabled={isDenoising}
          onChange={(next) => update(spec.key, next)}
          color="gray"
        />
      </Stack>
    )
  }

  return (
    <>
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
                  <Group gap="xs">
                    <Badge
                      size="sm"
                      variant="light"
                      color={DENOISE_BADGE_COLOR[denoiseState]}
                      aria-live="polite"
                    >
                      {t(DENOISE_LABEL_KEY[denoiseState])}
                      {denoiseState === 'running' ? ` ${denoiseProgress}%` : ''}
                    </Badge>
                    <Tooltip label={t(denoiseHintKey)}>
                      <Button
                        size="compact-xs"
                        variant="subtle"
                        title={t(denoiseHintKey)}
                        onClick={() => setDenoiseConfirmOpen(true)}
                        disabled={isAvailableDenoising()}
                        loading={denoiseState === 'running'}
                      >
                        {t('adjustments.auto')}
                      </Button>
                    </Tooltip>
                    {image?.denoised && denoiseComparison && !isDenoising && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        onClick={openDenoiseComparison}
                      >
                        {t('denoiseCompare.button')}
                      </Button>
                    )}
                    {denoiseState === 'running' && (
                      <Button
                        size="compact-xs"
                        variant="light"
                        color="red"
                        onClick={cancelDenoise}
                      >
                        {t('adjustments.stopDenoise')}
                      </Button>
                    )}
                  </Group>
                </Group>
                {denoiseState === 'running' && (
                  <Stack gap={4}>
                    <Progress
                      value={denoiseProgress}
                      size="sm"
                      radius="xl"
                      color="blue"
                      aria-label={t('adjustments.denoiseProgress')}
                    />
                    <Text size="xs" ta="right" c="dimmed">{denoiseProgress}%</Text>
                  </Stack>
                )}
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

      <ConfirmDialog
        opened={denoiseConfirmOpen}
        onClose={() => setDenoiseConfirmOpen(false)}
        onConfirm={confirmDenoise}
        title={t('adjustments.denoiseConfirmTitle')}
        message={t('adjustments.denoiseConfirmMessage')}
        confirmLabel={t('adjustments.denoiseConfirmAction')}
        cancelLabel={t('confirm.cancel')}
        confirmColor="blue"
      />

      <Modal
        opened={denoiseComparisonOpen}
        onClose={closeDenoiseComparison}
        title={t('denoiseCompare.title')}
        size="90vw"
        centered
      >
        {denoiseComparison && (
          <ReactCompareImage
            leftImage={denoiseComparison.beforeUrl}
            rightImage={denoiseComparison.afterUrl}
            leftImageLabel={t('denoiseCompare.before')}
            rightImageLabel={t('denoiseCompare.after')}
            sliderLineColor="var(--mantine-color-blue-5)"
          />
        )}
      </Modal>
    </>
  )
}
