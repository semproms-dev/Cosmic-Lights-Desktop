import { NumberInput, Slider, Text } from '@mantine/core'
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import classes from './AdvancedCurvesModal.module.css'
import { usePreferences } from '../../preferences/PreferencesProvider'
import { GREY_COLOUR_DARK, GREY_COLOUR_LIGHT } from '../../utils'

import { NEUTRAL_LEVELS, type TonalLevels } from '../../editor/tonalCurve'
export function TonalRange({ disabled = false, onChange, value }: { value?: TonalLevels; disabled?: boolean; onChange?: (levels: TonalLevels) => void }) {
  const { t } = useTranslation(['common'])
  const [localLevels, setLevels] = useState<TonalLevels>(NEUTRAL_LEVELS)
  const levels = value ?? localLevels
  const update = (key: keyof TonalLevels, value: number) => {
    if (!Number.isFinite(value)) return
    const bounds = controls.find(control => control.key === key)!
    const clamped = Math.round(Math.max(bounds.min, Math.min(bounds.max, value)) * 1000) / 1000
    const next = { ...levels, [key]: clamped }
    setLevels(next)
    onChange?.(next)
  }
  const controls = [
    { key: 'shadows', min: 0, max: levels.midtones - 0.001 },
    { key: 'midtones', min: levels.shadows + 0.001, max: levels.highlights - 0.001 },
    { key: 'highlights', min: levels.midtones + 0.001, max: 1 },
  ] as const
  return <div>
    <div className={classes.tonalRamp}>
      {controls.map(({ key, min, max }) => <Slider key={key} min={0} max={1} step={0.001} label={null}
        className={classes.tonalHandle} thumbLabel={t(`curves.advanced.${key}`)}
        classNames={{ track: classes.rampTrack, thumb: `${classes.rampThumb} ${classes[key]}` }}
        value={levels[key]} disabled={disabled}
        onChange={next => update(key, Math.max(min, Math.min(max, next)))} />)}
    </div>
    <div className={classes.tonalControls}>
      {controls.map(({ key, min, max }) => <ToneControl key={key} label={t(`curves.advanced.${key}`)}
        value={levels[key]} min={min} max={max} disabled={disabled} onChange={next => update(key, next)} />)}
    </div>
  </div>
}


export function ToneControl({ label, value, min, max, disabled, onChange, step = 0.001, precision = 3 }: {
  label: string; value: number; min: number; max: number; step?: number; precision?: number; disabled: boolean; onChange: (value: number) => void
}) {
  const { t } = useTranslation(['common'])
  const { preferences } = usePreferences()
  const id = useId()
  const [text, setText] = useState(value.toFixed(precision))
  const [previousValue, setPreviousValue] = useState(value)
  if (previousValue !== value) {
    setPreviousValue(value)
    setText(value.toFixed(precision))
  }
  return <div className={classes.tonalControl}>
    <Text component="label" htmlFor={id} size="sm">{label}</Text>
    <Slider color={preferences.appearance === 'light' ? GREY_COLOUR_LIGHT : GREY_COLOUR_DARK}
      min={min} max={max} step={step} value={value} disabled={disabled}
      label={null} thumbLabel={t('curves.advanced.toneSlider', { tone: label })}
      onChange={onChange} />
    <NumberInput id={id} min={min} max={max} step={step} value={text} disabled={disabled}
      size="xs" decimalScale={precision} fixedDecimalScale allowDecimal={precision > 0}
      aria-label={t('curves.advanced.toneValue', { tone: label })}
      onChange={next => {
        const raw = String(next)
        setText(raw)
        if (raw.trim() !== '' && Number.isFinite(Number(raw))) onChange(Number(raw))
      }}
      onBlur={() => setText(value.toFixed(precision))}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
  </div>
}
