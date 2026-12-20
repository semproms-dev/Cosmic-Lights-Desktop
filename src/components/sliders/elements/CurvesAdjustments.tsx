import { ActionIcon, Button, Group, SegmentedControl, Stack, Tooltip } from '@mantine/core'
import { IconRefresh } from '@tabler/icons-react'
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { CHANNELS, IDENTITY_CURVE, type ChannelId, type CurvePoint } from '../../../editor/curves'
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
import { useEditor } from '../../../editor/editorContext'

const SIZE = 256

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

export function CurvesAdjustments() {
  const { t } = useTranslation(['common'])
  const { curves, setCurve, commit, image } = useEditor()
  const [channel, setChannel] = useState<ChannelId>('rgb')
  const backgroundId = useId()
  const [backgroundStart, backgroundMiddle, backgroundEnd] = CHANNEL_BACKGROUNDS[channel]
  const svgRef = useRef<SVGSVGElement | null>(null)
  const dragIndex = useRef<number | null>(null)
  const changed = useRef(false)
  const disabled = image === null

  const points = curves[channel]
  const updatePoints = (next: CurvePoint[], mark = true) => {
    setCurve(channel, next)
    if (mark) changed.current = true
  }

  const resetChannel = () => {
    if (disabled) return
    setCurve(channel, IDENTITY_CURVE.map((p) => ({ ...p })))
    commit()
  }

  const onPointerDown = (event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled || !svgRef.current) return
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    const vx = svgToValueX(x, SIZE)
    const vy = svgToValueY(y, SIZE)

    let hit = -1
    for (let i = 0; i < points.length; i++) {
      const px = valueToSvgX(points[i].x, SIZE)
      const py = valueToSvgY(points[i].y, SIZE)
      if ((px - x) ** 2 + (py - y) ** 2 <= 10 * 10) {
        hit = i
        break
      }
    }

    if (hit === -1) {
      const inserted = insertPoint(points, { x: Math.round(vx), y: Math.round(vy) })
      if (inserted === points) return
      updatePoints(inserted)
      hit = inserted.findIndex((p) => p.x === Math.round(vx) && p.y === Math.round(vy))
      if (hit === -1) return
    }

    dragIndex.current = hit
    changed.current = false
    svgRef.current.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (disabled || dragIndex.current == null || !svgRef.current) return
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    const vx = svgToValueX(x, SIZE)
    const vy = svgToValueY(y, SIZE)
    const next = clampToNeighbors(points, dragIndex.current, { x: vx, y: vy })
    updatePoints(next)
  }

  const finishDrag = (event: React.PointerEvent<SVGSVGElement>) => {
    if (dragIndex.current == null) return
    dragIndex.current = null
    try {
      svgRef.current?.releasePointerCapture(event.pointerId)
    } catch {}
    if (changed.current) {
      commit()
      changed.current = false
    }
  }

  const onDoubleClick = (event: React.MouseEvent<SVGSVGElement>) => {
    if (disabled || !svgRef.current) return
    const { x, y } = toSvgPoint(svgRef.current, event.clientX, event.clientY)
    for (let i = 1; i < points.length - 1; i++) {
      const px = valueToSvgX(points[i].x, SIZE)
      const py = valueToSvgY(points[i].y, SIZE)
      if ((px - x) ** 2 + (py - y) ** 2 <= 10 * 10) {
        updatePoints(removePoint(points, i))
        commit()
        break
      }
    }
  }

  const stroke = '#ffffff'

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

      <svg
        ref={svgRef}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="tone-curve"
        aria-label={t(`curves.${channel}`)}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={onDoubleClick}
        style={{ touchAction: 'none', cursor: disabled ? 'default' : 'crosshair', opacity: disabled ? 0.5 : 1 }}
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
        <rect width={SIZE} height={SIZE} fill={`url(#${backgroundId})`} pointerEvents="none" />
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
        <path d={curvePath(points)} fill="none" stroke={stroke} strokeWidth={2} />
        {points.map((p, i) => (
          <circle
            key={`${p.x}-${p.y}-${i}`}
            cx={valueToSvgX(p.x, SIZE)}
            cy={valueToSvgY(p.y, SIZE)}
            r={4.5}
            fill={i === 0 || i === points.length - 1 ? 'var(--mantine-color-body)' : stroke}
            stroke={stroke}
            strokeWidth={2}
          />
        ))}
      </svg>
      <Button color='gray'>Manejo de curvas avanzado</Button>
    </Stack>
  )
}
