import { NEUTRAL_ZONES, ZONE_KEYS, type TonalZones } from '../../../editor/tonalZones'
import { ToneControl } from '../../modals/TonalRange'
import type { ColorHistogram } from '../../../editor/colorHistogram'
import { tonalCurve, tonalCurveSource, NEUTRAL_LEVELS, type TonalLevels } from '../../../editor/tonalCurve'
import { TonalRange } from '../../modals/TonalRange'
import { AdvancedCurvesPreview } from '../../modals/AdvancedCurvesPreview'
import { AdvancedCurvesComparison } from '../../modals/AdvancedCurvesComparison'
import { CurveEditor } from './CurveEditor'
import { ActionIcon, Button, Group, Modal, SegmentedControl, Stack, Text, Tooltip } from '@mantine/core'
import { IconArrowLeft, IconArrowRight, IconRefresh } from '@tabler/icons-react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import classes from '../../modals/AdvancedCurvesModal.module.css';

import { CHANNELS, IDENTITY_CURVE, type ChannelId } from '../../../editor/curves'
import { useEditor } from '../../../editor/editorContext'
import { usePreferences } from '../../../preferences/PreferencesProvider'

interface AdvancedCurvesModalProps {
  opened: boolean
  onClose: () => void
}

export function AdvancedCurvesModal({ opened, onClose }: AdvancedCurvesModalProps) {
  const { t } = useTranslation(['common'])
  const [dirty, setDirty] = useState(false)
  const [confirmClose, setConfirmClose] = useState(false)
  useEffect(() => {
    if (!opened) { setDirty(false); setConfirmClose(false) }
  }, [opened])
  const requestClose = () => {
    if (dirty) setConfirmClose(true)
    else onClose()
  }
  return <Modal opened={opened} onClose={requestClose} title={t('curves.advanced.title')} fullScreen>
    {opened && <AdvancedCurvesWorkspace onClose={requestClose} onApply={onClose} onDirtyChange={setDirty} />}
    <Modal opened={confirmClose} onClose={() => setConfirmClose(false)}
      title={t('curves.advanced.unsavedTitle')} centered>
      <Text size="sm">{t('curves.advanced.unsavedMessage')}</Text>
      <Group justify="flex-end" mt="md">
        <Button variant="default" onClick={() => setConfirmClose(false)}>{t('curves.advanced.keepEditing')}</Button>
        <Button color="red" onClick={() => { setConfirmClose(false); onClose() }}>{t('curves.advanced.discard')}</Button>
      </Group>
    </Modal>
  </Modal>
}

function AdvancedCurvesWorkspace({ onClose, onApply, onDirtyChange }: { onClose: () => void; onApply: () => void; onDirtyChange: (dirty: boolean) => void }) {
  const { t } = useTranslation(['common'])
  const { curves, image, setCurve, commit, isDenoising } = useEditor()
  const [initialCurves] = useState(() => structuredClone(curves))
  const [initialSources] = useState(() => Object.fromEntries(
    CHANNELS.map(c => [c, structuredClone(tonalCurveSource(curves[c]))]),
  ) as Record<ChannelId, ReturnType<typeof tonalCurveSource>>)
  const [initialImage] = useState(image)
  const [comparing, setComparing] = useState(false)
  const [histogram, setHistogram] = useState<ColorHistogram | null>(null)
  const [channel, setChannel] = useState<ChannelId>('rgb')
  const [draftCurves, setDraftCurves] = useState(() => ({
    rgb: structuredClone(tonalCurveSource(curves.rgb).points),
    red: structuredClone(tonalCurveSource(curves.red).points),
    green: structuredClone(tonalCurveSource(curves.green).points),
    blue: structuredClone(tonalCurveSource(curves.blue).points),
  }))
  const {preferences} = usePreferences();
  const [panelPosition, setPanelPosition] = useState<String>(preferences.advancedMenuPosition);
  const [levels, setLevels] = useState<Record<ChannelId, TonalLevels>>(() => ({
    rgb: { ...tonalCurveSource(curves.rgb).levels }, red: { ...tonalCurveSource(curves.red).levels },
    green: { ...tonalCurveSource(curves.green).levels }, blue: { ...tonalCurveSource(curves.blue).levels },
  }))
  const [zones, setZones] = useState<Record<ChannelId, TonalZones>>(() => ({
    rgb: { ...tonalCurveSource(curves.rgb).zones }, red: { ...tonalCurveSource(curves.red).zones },
    green: { ...tonalCurveSource(curves.green).zones }, blue: { ...tonalCurveSource(curves.blue).zones },
  }))
  const effectiveCurves = useMemo(() => ({
    rgb: tonalCurve(draftCurves.rgb, levels.rgb, zones.rgb), red: tonalCurve(draftCurves.red, levels.red, zones.red),
    green: tonalCurve(draftCurves.green, levels.green, zones.green), blue: tonalCurve(draftCurves.blue, levels.blue, zones.blue),
  }), [draftCurves, levels, zones])
  const dirty = CHANNELS.some(c => {
    const initial = initialSources[c]
    return JSON.stringify(draftCurves[c]) !== JSON.stringify(initial.points)
      || JSON.stringify(levels[c]) !== JSON.stringify(initial.levels)
      || JSON.stringify(zones[c]) !== JSON.stringify(initial.zones)
  })
  useEffect(() => { onDirtyChange(dirty) }, [dirty, onDirtyChange])
  const displayPoints = effectiveCurves[channel]
  const unavailable = image === null || image !== initialImage || isDenoising
  const apply = () => {
    if (unavailable) return
    for (const c of CHANNELS) setCurve(c, effectiveCurves[c])
    commit()
    onApply()
  }
  return <>
    <div className={`${classes.workspace} ${panelPosition === 'left' ? classes.previewRight : classes.previewLeft}`}>
      <section className={classes.graphPanel} aria-label={t('curves.advanced.graph')} aria-disabled={comparing}>
        <div className={classes.graph}>
          <Group justify="space-between" id='tonal-zone-adjustments' style={{flexDirection: panelPosition === 'right' ? 'row-reverse' : 'row'}}>
            <SegmentedControl disabled={comparing} value={channel} onChange={value => {
                  const next = CHANNELS.find(c => c === value); 
                  if (next) 
                    setChannel(next)
                }
              }
              data={CHANNELS.map(c => ({ value: c, label: t(`curves.${c}`) }))} />
              <Group style={{ flexDirection: panelPosition === 'right' ? 'row-reverse' : 'row'}}>
                <Tooltip label={t('curves.resetChannel')}>
                <ActionIcon aria-label={t('curves.resetChannel')} variant="subtle"
                  disabled={comparing} onClick={() => {
                    setDraftCurves(current => ({ ...current, [channel]: IDENTITY_CURVE.map(p => ({ ...p })) }))
                    setLevels(current => ({ ...current, [channel]: NEUTRAL_LEVELS }))
                    setZones(current => ({ ...current, [channel]: { ...NEUTRAL_ZONES } }))
                  }}>
                <IconRefresh size={16} />
                </ActionIcon>
              </Tooltip>
              <Tooltip
                label={panelPosition === 'right' ? t('curves.changePositionLeft') : t('curves.changePositionRight')}
              >
                <ActionIcon
                  variant='subtle'
                  disabled={comparing}
                  onClick={() => {
                    setPanelPosition(panelPosition === 'left' ? 'right' : 'left')
                  }}
                >
                { panelPosition === 'left' ?  <IconArrowRight /> : <IconArrowLeft />}
                </ActionIcon>
              </Tooltip>
            </Group>
            
          </Group>
          <CurveEditor 
            appearance="advanced" 
            histogram={histogram} 
            channel={channel} 
            points={displayPoints}
            onChange={points => {
              setDraftCurves(current => ({ ...current, [channel]: tonalCurveSource(points).points }))
              setLevels(current => ({ ...current, [channel]: tonalCurveSource(points).levels }))
            }}
            disabled={unavailable || comparing} aria-label={t('curves.advanced.graph')} />
          <div className={classes.axis} aria-hidden="true">
            {[0, 0.25, 0.5, 0.75, 1].map(value => <Text component="span" size="xs" c="dimmed" key={value}>{value}</Text>)}
          </div>
        </div>
        <div className={classes.graphControls}>
          <TonalRange value={levels[channel]} disabled={unavailable || comparing}
            onChange={next => setLevels(current => ({ ...current, [channel]: next }))} />
        <fieldset className={classes.zones} disabled={unavailable || comparing}>
          <Text component="legend" size="sm" fw={600}>{t('curves.advanced.zones.title')}</Text>
          {ZONE_KEYS.map(key => <ToneControl key={`${channel}-${key}`} label={t(`curves.advanced.zones.${key}`)}
            value={zones[channel][key]} min={-100} max={100} step={1} precision={0} disabled={unavailable}
            onChange={value => {
              if (!Number.isFinite(value)) return
              setZones(current => ({ ...current, [channel]: { ...current[channel], [key]: Math.round(Math.max(-100, Math.min(100, value))) } }))
            }} />)}
        </fieldset>
        </div>
      </section>
      <section className={classes.previewPanel} aria-label={t('curves.advanced.preview')}>
        {comparing ? <AdvancedCurvesComparison before={initialCurves} after={effectiveCurves} /> : <AdvancedCurvesPreview previewCurves={effectiveCurves} onHistogram={setHistogram} />}
      </section>
    </div>
    <Group justify="space-between" mt="md">
      <Group gap="xs" role="group" aria-label={t('curves.advanced.compare')}>
        <Button disabled={!dirty} color={comparing ? 'gray' : 'black'} variant={comparing ? 'light' : 'filled'} onClick={() => setComparing(value => !value)}>
          {comparing ? t('curves.advanced.exitCompare') : t('curves.advanced.compareButton')}
        </Button>
      </Group>
      <Group>
      <Button variant="default" onClick={onClose}>{t('curves.advanced.cancel')}</Button>
      <Button color='rgb(58, 58, 58)' disabled={unavailable} onClick={apply}>{t('curves.advanced.apply')}</Button>
      </Group>
    </Group>
  </>
}

export function CurvesAdjustments() {
  const { t } = useTranslation(['common'])
  const { curves, setCurve, commit, image, isDenoising } = useEditor()
  const [channel, setChannel] = useState<ChannelId>('rgb')
  const disabled = image === null
  const [advancedOpened, setAdvancedOpened] = useState(false);

  const resetChannel = () => {
    if (disabled) return
    setCurve(channel, IDENTITY_CURVE.map((p) => ({ ...p })))
    commit()
  }

  return (
    <Stack gap="sm">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <SegmentedControl
          fullWidth
          size="xs"
          value={channel}
          onChange={(v) => setChannel(v as ChannelId)}
          data={CHANNELS.map((c) => ({ value: c, label: t(`curves.${c}`) }))}
          disabled={disabled}
        />
        <Tooltip label={t('curves.resetChannel')}>
          <ActionIcon
            variant="subtle"
            aria-label={t('curves.resetChannel')}
            onClick={resetChannel}
            disabled={disabled}
          >
            <IconRefresh size={16} />
          </ActionIcon>
        </Tooltip>
      </Group>

      <CurveEditor
        channel={channel}
        points={curves[channel]}
        onChange={(next) => setCurve(channel, next)}
        onChangeEnd={commit}
        disabled={disabled}
        aria-label={t(`curves.${channel}`)}
      />
      <Button
        color='gray'
        disabled={disabled || isDenoising}
        onClick={() => {
          setAdvancedOpened(true)
        }}
        loading={advancedOpened}
      >
        {t('curves.advanced.open')}
      </Button>

      <AdvancedCurvesModal
        opened={advancedOpened}
        onClose={() => setAdvancedOpened(false)}
      />

    </Stack>
  )
}
