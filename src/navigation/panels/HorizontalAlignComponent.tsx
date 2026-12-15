import { Button, Stack, Text, Title } from '@mantine/core';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { horizonCrop } from '../../editor/horizonCrop';
import { useEditor } from '../../editor/editorContext';
import { usePreferences } from '../../preferences/PreferencesProvider';
import { GREY_COLOUR_DARK, GREY_COLOUR_LIGHT } from '../../utils';

type Point = { x: number; y: number };

/** The nearest horizontal, independent of the direction the line was drawn. */
export function horizonInclination(start: Point, end: Point): number {
  const degrees = Math.atan2(end.y - start.y, end.x - start.x) * 180 / Math.PI;
  return ((degrees + 270) % 180) - 90;
}

export function HorizontalAlignComponent() {
  const { t } = useTranslation('common');
  const { image, isDenoising, aligningHorizon, setAligningHorizon } = useEditor();
  const { preferences } = usePreferences();
  // Tool activation is temporary UI state; never carry it to another photo/panel.
  const deactivate = useRef(setAligningHorizon);
  deactivate.current = setAligningHorizon;
  useEffect(() => () => deactivate.current(false), [image]);
  useEffect(() => {
    if (isDenoising) deactivate.current(false);
  }, [isDenoising]);

  return (
    <Stack gap="xs">
      <Title order={5}>{t('horizon.title')}</Title>
      <Text size="xs" c="dimmed">{t('horizon.instructions')}</Text>
      <Button
        variant={'light'}
        color={preferences.appearance === 'light' ? GREY_COLOUR_LIGHT : GREY_COLOUR_DARK}
        c={preferences.appearance === 'light' ? undefined : 'white'}
        disabled={image === null || isDenoising}
        aria-pressed={aligningHorizon}
        onClick={() => setAligningHorizon(!aligningHorizon)}
      >
        {t(aligningHorizon ? 'horizon.cancel' : 'horizon.draw')}
      </Button>
    </Stack>
  );
}

export function HorizonOverlay() {
  const { aligningHorizon, image, isDenoising } = useEditor();
  return aligningHorizon && image !== null && !isDenoising ? <HorizonLine /> : null;
}

function HorizonLine() {
  const { t } = useTranslation('common');
  const { image, cropRegion, orientation, geometry, setCrop, angle, setRotationAngle, commit, setAligningHorizon } = useEditor();
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: Point; pointerId: number; angle: number } | null>(null);
  const [line, setLine] = useState<{ start: Point; end: Point } | null>(null);
  useEffect(() => { ref.current?.focus(); }, []);

  const point = (event: PointerEvent<HTMLDivElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const cancelDrag = () => { drag.current = null; setLine(null); };

  return (
    <div
      ref={ref}
      tabIndex={0}
      role="region"
      aria-label={t('horizon.instructions')}
      style={{ position: 'absolute', inset: 0, zIndex: 2, cursor: 'crosshair', touchAction: 'none', outline: 'none' }}
      onWheel={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') {
          event.preventDefault();
          setAligningHorizon(false);
        }
      }}
      onPointerDown={(event) => {
        if (event.button !== 0 || drag.current !== null) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.focus();
        const start = point(event);
        drag.current = { start, pointerId: event.pointerId, angle };
        setLine({ start, end: start });
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        setLine({ start: drag.current.start, end: point(event) });
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        if (current === null || current.pointerId !== event.pointerId) return;
        const end = point(event);
        cancelDrag();
        event.currentTarget.releasePointerCapture(event.pointerId);
        // Short clicks are too imprecise to define a useful horizon.
        if (Math.hypot(end.x - current.start.x, end.y - current.start.y) < 20) return;
        if (image === null) return;
        const nextAngle = current.angle - horizonInclination(current.start, end);
        setRotationAngle(nextAngle);
        setCrop(horizonCrop(cropRegion, image.width, image.height,
          { ...orientation, angleDeg: nextAngle }, geometry));
        commit();
        setAligningHorizon(false);
      }}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag}
    >
      {line && (
        <svg width="100%" height="100%" style={{ display: 'block', pointerEvents: 'none' }}>
          <line x1={line.start.x} y1={line.start.y} x2={line.end.x} y2={line.end.y} stroke="black" strokeWidth={4} />
          <line x1={line.start.x} y1={line.start.y} x2={line.end.x} y2={line.end.y} stroke="white" strokeWidth={2} />
          <circle cx={line.start.x} cy={line.start.y} r={4} fill="white" stroke="black" />
          <circle cx={line.end.x} cy={line.end.y} r={4} fill="white" stroke="black" />
          <text x={(line.start.x + line.end.x) / 2} y={Math.max(20, (line.start.y + line.end.y) / 2 - 12)} textAnchor="middle" fill="white" stroke="black" strokeWidth={3} paintOrder="stroke" fontSize={14}>
            {(-horizonInclination(line.start, line.end)).toFixed(1)}°
          </text>
        </svg>
      )}
    </div>
  );
}
