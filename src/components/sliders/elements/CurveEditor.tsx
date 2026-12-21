import { zoneInput, zoneOutput } from '../../../editor/tonalZones'
import { tonalCurveSource, tonalCurve, inputToControlX, controlToInputX } from '../../../editor/tonalCurve'
import { histogramPath, type ColorHistogram } from '../../../editor/colorHistogram'
import { useId, useRef, type PointerEvent, type MouseEvent } from 'react'
import type { ChannelId, CurvePoint } from '../../../editor/curves'
import {
  clampToNeighbors,
  insertPoint,
  interpolateMonotone,
  removePoint,
  svgToValueX,
  svgToValueY,
  valueToSvgX,
  valueToSvgY,
} from '../../../editor/curvesMath'
import { usePreferences } from '../../../preferences/PreferencesProvider'
import { findCurvePointAt } from '../../../utils'
import { useContextMenu, type ContextMenuItemOptions } from 'mantine-contextmenu'
import { useTranslation } from 'react-i18next'

const SIZE = 256
// Leave room for the radius and stroke of handles at the plot boundaries.
const HANDLE_PADDING = 8

// Opposing channel colors fade through neutral gray along the other diagonal.
const CHANNEL_BACKGROUNDS: Record<ChannelId, [string, string, string]> = {
  rgb: ['#303030', '#707070', '#b0b0b0'],
  red: ['#a8362e', '#707070', '#229b86'],
  green: ['#2d9d48', '#707070', '#a33299'],
  blue: ['#3048ab', '#707070', '#aea02d'],
}

function toSvgPoint(svg: SVGSVGElement, clientX: number, clientY: number) {
  const ctm = svg.getScreenCTM()
  if (!ctm) return { x: 0, y: 0 }
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY
  const p = pt.matrixTransform(ctm.inverse())
  return { x: p.x, y: p.y }
}

function curvePath(points: CurvePoint[]) {
  const evalCurve = interpolateMonotone(points)
  let d = ''
  for (let x = 0; x <= 255; x += 2) {
    const y = evalCurve(x)
    const sx = valueToSvgX(x, SIZE)
    const sy = valueToSvgY(y, SIZE)
    d += `${x === 0 ? 'M' : 'L'} ${sx} ${sy} `
  }
  return d.trim()
}

export interface CurveEditorProps {
  channel: ChannelId
  histogram?: ColorHistogram | null
  showPoints?: boolean
  appearance?: 'compact' | 'advanced'
  points: CurvePoint[]
  onChange: (points: CurvePoint[]) => void
  onChangeEnd?: () => void
  disabled?: boolean
  'aria-label': string
}

/** Controlled curve graph shared by the panel and local preview editors. */
export function CurveEditor({ channel, points, onChange, onChangeEnd, disabled = false, 'aria-label': ariaLabel, appearance = 'compact', showPoints = true, histogram }: CurveEditorProps) {
  // Render samples and editable nodes are separate representations.
  const source = tonalCurveSource(points)
  const { preferences } = usePreferences();
  const { t } = useTranslation(['common'])
  const { showContextMenu } = useContextMenu()
  const controls = source.points
  const editablePoints = showPoints && (controls !== points || controls.length <= 24)
  const visibleX = (x: number) => controlToInputX(x, source.levels)
  const backgroundId = useId()
  const [backgroundStart, backgroundMiddle, backgroundEnd] = CHANNEL_BACKGROUNDS[channel]
  const svgRef = useRef<SVGSVGElement>(null)
  const dragIndex = useRef<number | null>(null)
  const changed = useRef(false)
  const updatePoints = (next: CurvePoint[]) => {
    onChange(tonalCurve(next, source.levels, source.zones))
    changed.current = true
  }
  const handleContextMenu = (event: MouseEvent<SVGSVGElement>) => {
    event.preventDefault()
    if (disabled || !editablePoints) return
    const pointIndex = findCurvePointAt(event, controls, source.zones, visibleX, SIZE)
    const canRemove = pointIndex > 0 && pointIndex < controls.length - 1
    const items: ContextMenuItemOptions[] = [{
      key: 'remove-point',
      title: t('curves.advanced.removePoint'),
      disabled: !canRemove,
      onClick: () => {
        if (!canRemove) return
        onChange(removePoint(controls, pointIndex))
        onChangeEnd?.()
      },
    }]
    showContextMenu(items)(event)
  }

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || !editablePoints || !svgRef.current) return
    changed.current = false
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    const vx = inputToControlX(svgToValueX(x, SIZE), source.levels)
    const vy = zoneInput(svgToValueY(y, SIZE), source.zones)

    let hit = -1
    for (let i = 0; i < controls.length; i++) {
      const px = valueToSvgX(visibleX(controls[i].x), SIZE)
      const py = valueToSvgY(zoneOutput(controls[i].y, source.zones), SIZE)
      if ((px - x) ** 2 + (py - y) ** 2 <= 10 * 10) {
        hit = i
        break
      }
    }

    if (hit === -1) {
      const inserted = insertPoint(controls, { x: Math.round(vx), y: Math.round(vy) })
      if (inserted === controls) return
      updatePoints(inserted)
      hit = inserted.findIndex((p) => p.x === Math.round(vx) && p.y === Math.round(vy))
      if (hit === -1) return
    }

    dragIndex.current = hit
    svgRef.current.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || !editablePoints || dragIndex.current == null || !svgRef.current) return
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    const vx = inputToControlX(svgToValueX(x, SIZE), source.levels)
    const vy = zoneInput(svgToValueY(y, SIZE), source.zones)
    const next = clampToNeighbors(controls, dragIndex.current, { x: vx, y: vy })
    if (dragIndex.current === 0) {
      const shadows = Math.max(0, Math.min(source.levels.midtones - 0.001, svgToValueX(x, SIZE) / 255))
      onChange(tonalCurve(next, { ...source.levels, shadows }, source.zones))
      changed.current = true
    } else {
      updatePoints(next)
    }
  }

  const finishDrag = (event: PointerEvent<SVGSVGElement>) => {
    if (dragIndex.current == null) return
    dragIndex.current = null
    try {
      svgRef.current?.releasePointerCapture(event.pointerId)
    } catch {}
    if (changed.current) {
      onChangeEnd?.()
      changed.current = false
    }
  }

  const onDoubleClick = (event: MouseEvent<SVGSVGElement>) => {
    if (disabled || !editablePoints || !svgRef.current) return
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    for (let i = 1; i < controls.length - 1; i++) {
      const px = valueToSvgX(visibleX(controls[i].x), SIZE)
      const py = valueToSvgY(zoneOutput(controls[i].y, source.zones), SIZE)
      if ((px - x) ** 2 + (py - y) ** 2 <= 10 * 10) {
        updatePoints(removePoint(controls, i))
        onChangeEnd?.()
        break
      }
    }
  }

  let stroke: string;
  let backgroundEditor = 'rgb(4, 4, 4)';
  switch (channel) {
    case 'rgb':
      stroke = preferences.appearance === 'light' ? 'black' : 'white';
      break;
    case 'green':
      stroke = '#005c24';
      break;
    default:
      stroke = channel;
      break;
  }

  switch(preferences.appearance) {
    case 'gray': 
      backgroundEditor = 'rgb(93, 90, 90)'
      break;
    case 'light':
      backgroundEditor = 'rgb(233, 223, 223)';
      break;
    case 'dark':
      backgroundEditor =  'rgb(4, 4, 4)';
      break;
  }

  return (
    <div>
      <svg
        ref={svgRef}
        viewBox={`${-HANDLE_PADDING} ${-HANDLE_PADDING} ${SIZE + HANDLE_PADDING * 2} ${SIZE + HANDLE_PADDING * 2}`}
        className="tone-curve"
        data-appearance={appearance}
        preserveAspectRatio={appearance === 'advanced' ? 'none' : 'xMidYMid meet'}
        aria-label={ariaLabel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={onDoubleClick}
        onContextMenu={handleContextMenu}
        style={{ touchAction: 'none', cursor: disabled || !editablePoints ? 'default' : 'crosshair', opacity: disabled ? 0.5 : 1 }}
      >
        <defs>
          <linearGradient
            id={backgroundId}
            x1="0%"
            y1={channel === 'rgb' ? '100%' : '0%'}
            x2="100%"
            y2={channel === 'rgb' ? '0%' : '100%'}
          >
            <stop offset="0%" stopColor={backgroundStart} />
            <stop offset="50%" stopColor={backgroundMiddle} />
            <stop offset="100%" stopColor={backgroundEnd} />
          </linearGradient>
        </defs>
        {/**AQUI */}
        <rect width={SIZE} height={SIZE} fill={appearance === 'advanced' ? backgroundEditor : `url(#${backgroundId})`} pointerEvents="none" />
        {histogram && (channel === 'rgb' ? ['red', 'green', 'blue'] as const : [channel]).map(key => (
          <path key={`histogram-${key}`} data-histogram-channel={key}
            d={histogramPath(histogram[key], Math.max(1, ...histogram.red, ...histogram.green, ...histogram.blue), SIZE, SIZE)}
            fill={{ red: '#ff5555', green: '#55d276', blue: '#5795ff' }[key]} fillOpacity={0.28} stroke="none" pointerEvents="none" />
        ))}
        {[64, 128, 192].map((v) => (
          <g key={v}>
            <line
              x1={v}
              y1={0}
              x2={v}
              y2={SIZE}
              stroke="rgba(128, 128, 128, 0.4)"
              strokeWidth={1}
            />
            <line
              x1={0}
              y1={v}
              x2={SIZE}
              y2={v}
              stroke="rgba(128, 128, 128, 0.4)"
              strokeWidth={1}
            />
          </g>
        ))}
        <line
          className="tone-curve-identity"
          x1={0}
          y1={SIZE}
          x2={SIZE}
          y2={0}
        />
        <path d={curvePath(points)} fill="none" stroke={stroke} strokeWidth={1} />
        {editablePoints && controls.map((p, i) => (
          <circle
            key={`${p.x}-${p.y}-${i}`}
            cx={valueToSvgX(visibleX(p.x), SIZE)}
            cy={valueToSvgY(zoneOutput(p.y, source.zones), SIZE)}
            r={4.5}
            fill={i === 0 || i === controls.length - 1 ? 'var(--mantine-color-body)' : stroke}
            stroke={stroke}
            strokeWidth={2}
          />
        ))}
      </svg>
      </div>
  )
}
