import { useRef, type PointerEvent } from 'react'

import { GRADING_DEFAULT_HUE, GRADING_DEFAULT_SAT } from '../../../editor/adjustments'
import { useEditorStatus } from '../../../editor/editorContext'

/** Rendered diameter of the wheel, in CSS pixels. */
const SIZE = 120
/** Thumb diameter. The pointer target is the whole disc; this only paints. */
const THUMB = 14
/** Where saturation 100% sits: the thumb's centre track, inside the rim. */
const TRACK_RADIUS = (SIZE - THUMB) / 2

/** The hue ring. 30° steps read as smooth without 360 colour stops. */
const HUE_RING = `conic-gradient(${Array.from({ length: 13 }, (_, index) => `hsl(${index * 30} 75% 55%)`).join(', ')})`

interface GradingWheelProps {
  /** Zone name. Spoken by assistive technology; the wheel paints no title. */
  'aria-label': string
  /** Tint hue in degrees 0..360, straight from the store. */
  hue: number
  /** Tint strength as a percentage 0..100, straight from the store. */
  saturation: number
  /** Live preview: fires on every pointer move and arrow press. */
  onChange: (hue: number, saturation: number) => void
  /** Undo checkpoint: once per drag, when the pointer is released. */
  onChangeEnd: () => void
}

/** Pointer offset from the centre -> hue in degrees, 0 at 12 o'clock, clockwise. */
function hueFromOffset(dx: number, dy: number): number {
  return (Math.atan2(dx, -dy) * (180 / Math.PI) + 360) % 360
}

/** Pointer offset from the centre -> saturation percentage. Past the rim clamps to 100. */
function saturationFromOffset(dx: number, dy: number): number {
  return Math.min(100, Math.round((Math.hypot(dx, dy) / TRACK_RADIUS) * 100))
}

/**
 * One colour-grading wheel: hue is the angle around the disc, saturation the
 * distance from its centre. The polar-to-angle conversion lives here and only
 * here — the store keeps degrees and a percentage, never the pointer's (x, y),
 * so this disc's rendered radius never leaks into the data model.
 *
 * A zone with saturation 0 is an exact identity whatever its hue, so the centre
 * of the disc *is* the neutral: the thumb parked there means "no tint".
 */
export function GradingWheel({ 'aria-label': ariaLabel, hue, saturation, onChange, onChangeEnd }: GradingWheelProps) {
  const { image } = useEditorStatus()
  const disc = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)
  const disabled = image === null

  const applyFromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = disc.current?.getBoundingClientRect()
    if (rect === undefined) {
      return
    }
    const dx = event.clientX - (rect.left + rect.width / 2)
    const dy = event.clientY - (rect.top + rect.height / 2)
    onChange(hueFromOffset(dx, dy), saturationFromOffset(dx, dy))
  }

  /** Thumb centre for the stored values — the exact inverse of the two reads above. */
  const angle = (hue * Math.PI) / 180
  const radius = (saturation / 100) * TRACK_RADIUS
  const thumbX = SIZE / 2 + radius * Math.sin(angle)
  const thumbY = SIZE / 2 - radius * Math.cos(angle)

  return (
    <div
      ref={disc}
      role="slider"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={360}
      aria-valuenow={Math.round(hue)}
      aria-valuetext={`${Math.round(hue)}\u00B0 / ${Math.round(saturation)}%`}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      onPointerDown={(event) => {
        if (disabled) {
          return
        }
        // Capture so a drag that wanders off the disc keeps driving it —
        // without it the thumb freezes the moment the pointer leaves.
        event.currentTarget.setPointerCapture(event.pointerId)
        dragging.current = true
        applyFromPointer(event)
      }}
      onPointerMove={(event) => {
        if (dragging.current) {
          applyFromPointer(event)
        }
      }}
      onPointerUp={(event) => {
        if (!dragging.current) {
          return
        }
        dragging.current = false
        applyFromPointer(event)
        // The single undo checkpoint of the drag. Every move before it only
        // previewed; committing per move would flood the history.
        onChangeEnd()
      }}
      onPointerCancel={() => {
        if (dragging.current) {
          dragging.current = false
          onChangeEnd()
        }
      }}
      onKeyDown={(event) => {
        if (disabled) {
          return
        }
        let nextHue = hue
        let nextSaturation = saturation
        switch (event.key) {
          case 'ArrowLeft':
            nextHue = (hue - 3 + 360) % 360
            break
          case 'ArrowRight':
            nextHue = (hue + 3) % 360
            break
          case 'ArrowDown':
            nextSaturation = Math.max(0, saturation - 5)
            break
          case 'ArrowUp':
            nextSaturation = Math.min(100, saturation + 5)
            break
          case 'Home':
            nextHue = GRADING_DEFAULT_HUE
            nextSaturation = GRADING_DEFAULT_SAT
            break
          default:
            return
        }
        event.preventDefault()
        onChange(nextHue, nextSaturation)
        // A key press is a complete gesture of its own, like ControlSlider's
        // arrow nudges: it previews and commits in one go.
        onChangeEnd()
      }}
      style={{
        position: 'relative',
        width: SIZE,
        height: SIZE,
        borderRadius: '50%',
        // The neutral centre fades the ring out, so the rim reads as "full
        // saturation" and the eye finds zero without hunting for the thumb.
        background: `radial-gradient(circle, var(--mantine-color-body) 0%, transparent 70%), ${HUE_RING}`,
        boxShadow: 'inset 0 0 0 1px var(--mantine-color-default-border)',
        cursor: disabled ? 'default' : 'crosshair',
        opacity: disabled ? 0.4 : undefined,
        touchAction: 'none',
        userSelect: 'none',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: thumbX,
          top: thumbY,
          width: THUMB,
          height: THUMB,
          borderRadius: '50%',
          // The thumb itself shows the tint: neutral gray at 0% saturation.
          background: `hsl(${hue} ${saturation}% 50%)`,
          border: '2px solid var(--mantine-color-white)',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.5)',
          transform: 'translate(-50%, -50%)',
          // The disc is the pointer target; the thumb only paints.
          pointerEvents: 'none',
        }}
      />
    </div>
  )
}
