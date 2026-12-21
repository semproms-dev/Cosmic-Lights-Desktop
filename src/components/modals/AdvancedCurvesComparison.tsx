import { useState } from 'react'
import { AdvancedCurvesPreview } from './AdvancedCurvesPreview'
import type { Curves } from '../../editor/curves'
import classes from './AdvancedCurvesModal.module.css'

export function AdvancedCurvesComparison({ before, after }: { before: Curves; after: Curves }) {
  const [position, setPosition] = useState(50)
  return <div className={classes.comparison}>
    <div className={classes.comparisonBase}><AdvancedCurvesPreview previewCurves={before} /></div>
    <div className={classes.comparisonAfter} style={{ clipPath: `inset(0 0 0 ${position}%)` }}><AdvancedCurvesPreview previewCurves={after} /></div>
    <div className={classes.comparisonDivider} style={{ left: `${position}%` }}>
      <div className={classes.comparisonHandle} aria-hidden="true"><span>‹</span><span>›</span></div>
    </div>
    <input className={classes.comparisonSlider} type="range" min={0} max={100} value={position}
      aria-label="Comparison position" onChange={event => setPosition(Number(event.currentTarget.value))} />
  </div>
}
