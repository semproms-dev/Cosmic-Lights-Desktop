import { memo, type ComponentProps } from 'react'
import { ControlSlider } from './ControlSlider'

type AdjustmentSliderProps = Omit<ComponentProps<typeof ControlSlider>, 'onChange' | 'onChangeEnd' | 'onReset'> & {
  adjustmentKey: string
  defaultValue: number
  setAdjustment: (key: string, value: number) => void
  commit: () => void
}

/** Keep unaffected slider rows out of updates to other adjustment values. */
export const AdjustmentSlider = memo(function AdjustmentSlider({
  adjustmentKey,
  defaultValue,
  setAdjustment,
  commit,
  ...props
}: AdjustmentSliderProps) {
  return (
    <ControlSlider
      {...props}
      onChange={(value) => setAdjustment(adjustmentKey, value)}
      onChangeEnd={commit}
      onReset={() => {
        setAdjustment(adjustmentKey, defaultValue)
        commit()
      }}
    />
  )
})
