import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { Button, Group, Image, Paper, ScrollArea, Stack, Text } from '@mantine/core'
import { IconRefresh, IconTrashX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { TrashEntry } from '../../editor/trash'
import { TRASH_CARD_HEIGHT, TRASH_GRID_GAP, trashGridWindow } from '../../editor/trashGridLayout'
import type { TrashThumbnailQueue } from '../../editor/trashThumbnailQueue'

interface TrashGridProps {
  entries: TrashEntry[]
  enabled: boolean
  disabled: boolean
  busyId: string | null
  thumbnails: TrashThumbnailQueue
  onRestore: (entry: TrashEntry) => void
  onDelete: (entry: TrashEntry) => void
}

const TrashCard = memo(function TrashCard({ entry, index, total, height, thumbnail, disabled, busy, formatter, onRestore, onDelete }: {
  entry: TrashEntry; index: number; total: number; height: number
  thumbnail: string | null | undefined; disabled: boolean; busy: boolean
  formatter: Intl.DateTimeFormat; onRestore: (entry: TrashEntry) => void; onDelete: (entry: TrashEntry) => void
}) {
  const { t } = useTranslation(['common'])
  const separator = Math.max(entry.originalPath.lastIndexOf('/'), entry.originalPath.lastIndexOf('\\'))
  const parent = separator > 0 ? entry.originalPath.slice(0, separator) : entry.originalPath
  return (
    <Paper role="listitem" aria-posinset={index + 1} aria-setsize={total} data-trash-entry-id={entry.id}
      p="sm" withBorder radius="md" style={{ height, minWidth: 0, overflow: 'hidden' }}>
      <Stack gap="xs" h="100%">
        <div style={{ height: 126, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--mantine-color-dark-6)', borderRadius: 'var(--mantine-radius-sm)', overflow: 'hidden' }}>
          {thumbnail ? <Image src={thumbnail} alt={entry.originalName} h={126} w="100%" fit="contain" /> : (
            <Text size="xs" c="dimmed">{t(thumbnail === undefined && !entry.recoveryRequired ? 'trash.loading' : 'trash.previewUnavailable')}</Text>
          )}
        </div>
        <Stack gap={2} style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <Text size="sm" fw={600} lineClamp={1} title={entry.originalName}>{entry.originalName}</Text>
          <Text size="xs" c="dimmed" lineClamp={1} title={parent}>{parent}</Text>
          <Text size="xs" c="dimmed" lineClamp={1}>{t('trash.deletedAt', { date: formatter.format(entry.deletedAtUnixMs) })}</Text>
          {entry.rating !== null && <Text size="xs" c="orange">{'★'.repeat(entry.rating)}</Text>}
          {entry.recoveryRequired && <Text size="xs" c="orange" lineClamp={3} title={t('trash.recoveryRequired')}>{t('trash.recoveryRequired')}</Text>}
        </Stack>
        <Group gap="xs" grow wrap="nowrap" style={{ flexShrink: 0 }}>
          <Button size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => onRestore(entry)} loading={busy} disabled={disabled || entry.recoveryRequired}>
            {t('trash.restore')}
          </Button>
          <Button size="compact-sm" color="red" variant="light" leftSection={<IconTrashX size={14} />}
            aria-label={`${t('trash.deletePermanently')}: ${entry.originalName}`} onClick={() => onDelete(entry)} disabled={disabled || entry.recoveryRequired}>
            {t('trash.deletePermanently')}
          </Button>
        </Group>
      </Stack>
    </Paper>
  )
})

export function TrashGrid({ entries, enabled, disabled, busyId, thumbnails, onRestore, onDelete }: TrashGridProps) {
  const { t, i18n } = useTranslation(['common'])
  const viewport = useRef<HTMLDivElement>(null)
  const frame = useRef<number | null>(null)
  const [geometry, setGeometry] = useState({ width: 600, height: 440, top: 0, cardHeight: TRASH_CARD_HEIGHT })
  const formatter = useMemo(() => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { dateStyle: 'medium', timeStyle: 'short' }), [i18n.resolvedLanguage, i18n.language])
  useSyncExternalStore(thumbnails.subscribe, thumbnails.snapshot)
  const layout = trashGridWindow(entries.length, geometry.width, geometry.height, geometry.top, geometry.cardHeight)
  const visibleEntries = useMemo(() => entries.slice(layout.start, layout.end), [entries, layout.start, layout.end])

  const measure = useCallback(() => {
    const node = viewport.current
    if (!node) return
    const fontSize = Number.parseFloat(getComputedStyle(node).fontSize) || 16
    setGeometry((current) => {
      const next = { width: node.clientWidth || current.width, height: node.clientHeight || current.height,
        top: node.scrollTop, cardHeight: Math.max(TRASH_CARD_HEIGHT, fontSize * 20) }
      return Object.keys(next).every((key) => next[key as keyof typeof next] === current[key as keyof typeof current]) ? current : next
    })
  }, [])

  const scheduleMeasure = useCallback(() => {
    if (frame.current !== null) return
    frame.current = requestAnimationFrame(() => { frame.current = null; measure() })
  }, [measure])

  useEffect(() => {
    if (!enabled || !viewport.current) return
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport.current)
    return () => observer.disconnect()
  }, [enabled, measure])

  useEffect(() => () => { if (frame.current !== null) cancelAnimationFrame(frame.current) }, [])

  useEffect(() => {
    thumbnails.setVisible(visibleEntries, enabled)
    return () => thumbnails.setVisible([], false)
  }, [thumbnails, visibleEntries, enabled])

  // Deleting/restoring at the end must not leave the viewport past the new end.
  useEffect(() => {
    if (viewport.current && viewport.current.scrollTop !== layout.scrollTop) {
      viewport.current.scrollTop = layout.scrollTop
      measure()
    }
  }, [layout.scrollTop, measure])

  return (
    <ScrollArea type="auto" offsetScrollbars="y" scrollbars="y" viewportRef={viewport}
      viewportProps={{ tabIndex: 0, 'aria-label': t('trash.title'), 'data-trash-viewport': true } as React.ComponentProps<'div'>}
      onScrollPositionChange={scheduleMeasure} style={{ flex: 1, minHeight: 220, minWidth: 0 }}>
      <div role="list" aria-label={t('trash.title')} style={{ position: 'relative', height: layout.totalHeight }}>
        <div style={{ position: 'absolute', top: layout.offset, left: 0, right: 0, display: 'grid', gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`, gap: TRASH_GRID_GAP }}>
          {visibleEntries.map((entry, offset) => (
            <TrashCard key={entry.id} entry={entry} index={layout.start + offset} total={entries.length} height={geometry.cardHeight}
              thumbnail={thumbnails.read(entry.storedPath)} formatter={formatter} disabled={disabled} busy={busyId === entry.id} onRestore={onRestore} onDelete={onDelete} />
          ))}
        </div>
      </div>
    </ScrollArea>
  )
}
