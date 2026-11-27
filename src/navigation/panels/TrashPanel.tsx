import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Group, Image, Paper, ScrollArea, Stack, Text } from '@mantine/core'
import { IconRefresh, IconTrashX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { isRawPhotoName } from '../../components/canvas/rawFormats'
import { photoThumbnail } from '../../editor/photoLibrary'
import { useEditor } from '../../editor/editorContext'
import {
  emptyTrash,
  listTrashEntries,
  notifyPhotoRestored,
  notifyPhotosRestored,
  permanentlyDeleteTrashEntry,
  restoreTrashEntry,
  type TrashEntry,
} from '../../editor/trash'

export interface TrashBulkRequest {
  id: number
  action: 'restore' | 'delete'
}

type PendingDelete = { kind: 'entry'; entry: TrashEntry } | { kind: 'all' } | null

interface TrashPanelProps {
  bulkRequest: TrashBulkRequest | null
  onBulkActionHandled: () => void
}

function parentPath(path: string): string {
  const separator = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  return separator > 0 ? path.slice(0, separator) : path
}

export function TrashPanel({ bulkRequest, onBulkActionHandled }: TrashPanelProps) {
  const { t, i18n } = useTranslation(['common'])
  const { trashCount, refreshTrashCount } = useEditor()
  const [entries, setEntries] = useState<TrashEntry[]>([])
  const [thumbnails, setThumbnails] = useState<Record<string, string | null>>({})
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [emptying, setEmptying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null)
  const handledBulkRequest = useRef<TrashBulkRequest | null>(null)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setEntries(await listTrashEntries())
    } catch {
      setError(t('trash.loadError'))
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    let cancelled = false
    setThumbnails({})
    void (async () => {
      // Keep RAW preview extraction bounded so opening a large trash never
      // launches an unbounded set of decoders at once.
      for (let offset = 0; offset < entries.length; offset += 4) {
        const batch = entries.slice(offset, offset + 4)
        const results = await Promise.all(batch.map(async (entry) => {
          const photo = {
            path: entry.storedPath,
            name: entry.originalName,
            isRaw: isRawPhotoName(entry.originalName),
          }
          return [entry.id, await photoThumbnail(photo)] as const
        }))
        if (cancelled) return
        setThumbnails((current) => ({ ...current, ...Object.fromEntries(results) }))
      }
    })()
    return () => { cancelled = true }
  }, [entries])

  const restore = async (entry: TrashEntry) => {
    setBusyId(entry.id)
    setError(null)
    try {
      const restored = await restoreTrashEntry(entry.id)
      setEntries((current) => current.filter((item) => item.id !== entry.id))
      await refreshTrashCount()
      notifyPhotoRestored(restored)
    } catch {
      setError(t('trash.restoreError', { name: entry.originalName }))
    } finally {
      setBusyId(null)
    }
  }

  const restoreAll = useCallback(async () => {
    setBusyId('bulk')
    setError(null)
    try {
      const currentEntries = await listTrashEntries()
      let failedCount = 0
      const restoredEntries: TrashEntry[] = []
      for (const entry of currentEntries) {
        try {
          const restored = await restoreTrashEntry(entry.id)
          restoredEntries.push(restored)
        } catch {
          failedCount += 1
        }
      }
      notifyPhotosRestored(restoredEntries)
      await refresh()
      await refreshTrashCount()
      if (failedCount > 0) setError(t('trash.restoreSomeError', { count: failedCount }))
    } catch {
      setError(t('trash.loadError'))
    } finally {
      setBusyId(null)
    }
  }, [refresh, refreshTrashCount, t])

  useEffect(() => {
    if (bulkRequest === null || handledBulkRequest.current === bulkRequest) return
    handledBulkRequest.current = bulkRequest
    if (bulkRequest.action === 'restore') void restoreAll()
    else setPendingDelete({ kind: 'all' })
    onBulkActionHandled()
  }, [bulkRequest, onBulkActionHandled, restoreAll])

  const confirmPermanentDelete = async () => {
    if (pendingDelete === null) return
    setError(null)
    if (pendingDelete.kind === 'entry') {
      const { entry } = pendingDelete
      setBusyId(entry.id)
      try {
        await permanentlyDeleteTrashEntry(entry.id)
        setEntries((current) => current.filter((item) => item.id !== entry.id))
        await refreshTrashCount()
        setPendingDelete(null)
      } catch {
        setError(t('trash.deleteError', { name: entry.originalName }))
      } finally {
        setBusyId(null)
      }
      return
    }

    setEmptying(true)
    try {
      await emptyTrash()
      setEntries([])
      await refreshTrashCount()
      setPendingDelete(null)
    } catch {
      setError(t('trash.emptyError'))
    } finally {
      setEmptying(false)
    }
  }

  const confirmTitle = pendingDelete?.kind === 'entry'
    ? t('trash.confirmDeleteTitle')
    : t('trash.confirmEmptyTitle')
  const confirmMessage = pendingDelete?.kind === 'entry'
    ? t('trash.confirmDeleteMessage', { name: pendingDelete.entry.originalName })
    : t('trash.confirmEmptyMessage', { count: entries.length })

  return (
    <Stack gap="sm" p="xs" style={{ minHeight: 320, maxHeight: '70vh' }}>
      <Group justify="space-between" wrap="nowrap">
        <Group gap="xs">
          <Badge size="sm" variant="light">{trashCount}</Badge>
          <Text size="sm" c="dimmed">{t('trash.itemCount', { count: trashCount })}</Text>
        </Group>
        <Group gap={4} wrap="nowrap">
          <Button size="compact-sm" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => void refresh()} loading={loading}>
            {t('trash.refresh')}
          </Button>
          <Button size="compact-sm" color="red" variant="light" leftSection={<IconTrashX size={14} />} onClick={() => setPendingDelete({ kind: 'all' })} disabled={entries.length === 0 || loading}>
            {t('trash.emptyAction')}
          </Button>
        </Group>
      </Group>

      {error && <Alert color="red" title={t('trash.errorTitle')}>{error}</Alert>}

      {loading ? (
        <Text size="sm" c="dimmed">{t('trash.loading')}</Text>
      ) : entries.length === 0 ? (
        <Text size="sm" c="dimmed">{t('trash.empty')}</Text>
      ) : (
        <ScrollArea type="auto" offsetScrollbars style={{ flex: 1, minHeight: 220 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 'var(--mantine-spacing-sm)', paddingRight: 'var(--mantine-spacing-xs)' }}>
            {entries.map((entry) => (
              <Paper key={entry.id} p="sm" withBorder radius="md">
                <Stack gap="xs">
                  <div style={{ height: 126, display: 'grid', placeItems: 'center', background: 'var(--mantine-color-dark-6)', borderRadius: 'var(--mantine-radius-sm)', overflow: 'hidden' }}>
                    {thumbnails[entry.id] ? (
                      <Image src={thumbnails[entry.id]} alt={entry.originalName} h={126} w="100%" fit="contain" />
                    ) : (
                      <Text size="xs" c="dimmed">{t('trash.previewUnavailable')}</Text>
                    )}
                  </div>
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text size="sm" fw={600} lineClamp={1} title={entry.originalName}>{entry.originalName}</Text>
                    <Text size="xs" c="dimmed" lineClamp={1} title={parentPath(entry.originalPath)}>{parentPath(entry.originalPath)}</Text>
                    <Text size="xs" c="dimmed">
                      {t('trash.deletedAt', { date: new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(entry.deletedAtUnixMs) })}
                    </Text>
                    {entry.rating !== null && <Text size="xs" c="orange">{'★'.repeat(entry.rating)}</Text>}
                  </Stack>
                  <Group gap="xs" grow>
                    <Button size="compact-sm" variant="default" leftSection={<IconRefresh size={14} />} onClick={() => void restore(entry)} loading={busyId === entry.id} disabled={busyId !== null || emptying}>
                      {t('trash.restore')}
                    </Button>
                    <Button size="compact-sm" color="red" variant="light" leftSection={<IconTrashX size={14} />} aria-label={`${t('trash.deletePermanently')}: ${entry.originalName}`} onClick={() => setPendingDelete({ kind: 'entry', entry })} disabled={busyId !== null || emptying}>
                      {t('trash.deletePermanently')}
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            ))}
          </div>
        </ScrollArea>
      )}

      <ConfirmDialog
        opened={pendingDelete !== null}
        onClose={() => { if (!emptying && busyId === null) setPendingDelete(null) }}
        onConfirm={() => void confirmPermanentDelete()}
        title={confirmTitle}
        message={confirmMessage}
        confirmLabel={t('trash.confirmDelete')}
        confirmColor="red"
        loading={emptying || busyId !== null}
      />
    </Stack>
  )
}
