import { useState } from 'react'
import {
  Accordion,
  Badge,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  Tooltip,
} from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { useEditor } from '../../editor/editorContext'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { DenoiseComparison } from '../../components/window/DenoiseComparison'

import { BasicAdjustments } from '../../components/sliders/elements/BasicAsjustmants'
import { ColorAdjustments } from '../../components/sliders/elements/ColorAdjustments'
import { CurvesAdjustments } from '../../components/sliders/elements/CurvesAdjustments'
import { DetailsAdjustments, NoiseAdjustments } from '../../components/sliders/elements/DetailsAdjustments'
import { EffectsAdjustments } from '../../components/sliders/elements/EffectsAdjustments'
import { Histogram } from '../../components/sliders/elements/Histogram'
import { usePreferences } from '../../preferences/PreferencesProvider'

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

/** Desktop presentation scaffold for the adjustments tool. The controls
 * themselves are store-backed; this panel only adds the denoise workflow. */
export function AdjustmentsPanel({
  valuePanel = ['basic'],
  onValuePanelChange = () => undefined,
}: {
  valuePanel?: string[]
  onValuePanelChange?: (value: string[]) => void
}) {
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
  const {preferences} = usePreferences();
  const [denoiseState, setDenoiseState] = useState<DenoiseState>('idle')
  const [denoiseProgress, setDenoiseProgress] = useState(0)
  const [denoiseConfirmOpen, setDenoiseConfirmOpen] = useState(false)
  const isRaw = image?.source === 'raw';

  // Reset before rendering controls for a new image.
  const [previousImage, setPreviousImage] = useState(image)
  if (previousImage !== image) {
    setPreviousImage(image)
    setDenoiseState('idle')
    setDenoiseProgress(0)
    setDenoiseConfirmOpen(false)
  }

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

  return (
    <>
    <div className="adjustments-panel-content">
      <div className="adjustments-histogram-sticky">
        {preferences.histogram && <Histogram />}
      </div>
      <Accordion multiple value={valuePanel} className="adjustments-accordion" onChange={onValuePanelChange}>
        <Accordion.Item  value='basic'>
          <Accordion.Control disabled={isDenoising}><Text fw={700}>{t('groups.basic')}</Text></Accordion.Control>
          <Accordion.Panel><BasicAdjustments /></Accordion.Panel>
        </Accordion.Item>
        <Accordion.Item value="color">
          <Accordion.Control disabled={isDenoising}><Text fw={700}>{t('groups.color')}</Text></Accordion.Control>
          <Accordion.Panel><ColorAdjustments /></Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="details">
          <Accordion.Control disabled={isDenoising}><Text fw={700}>{t('groups.details')}</Text></Accordion.Control>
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
                <NoiseAdjustments />
              </Stack>
            </Stack>
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="effects">
          <Accordion.Control disabled={isDenoising}><Text fw={700}>{t('groups.effects')}</Text></Accordion.Control>
          <Accordion.Panel><EffectsAdjustments /></Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="curves">
          <Accordion.Control disabled={isDenoising}><Text fw={700}>{t('groups.curves')}</Text></Accordion.Control>
          <Accordion.Panel><CurvesAdjustments /></Accordion.Panel>
        </Accordion.Item>
      </Accordion>

    </div>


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
        {denoiseComparison && <DenoiseComparison comparison={denoiseComparison} />}
      </Modal>
    </>
  )
}
