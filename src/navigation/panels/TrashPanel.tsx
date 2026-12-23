import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Group, Stack, Text } from '@mantine/core'
import { IconRefresh, IconTrashX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { TrashPerformanceControls } from '../../components/window/TrashPerformanceControls'
import { TrashOperationProgress } from '../../components/window/TrashOperationProgress'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { isRawPhotoName } from '../../components/canvas/rawFormats'
import { photoThumbnail } from '../../editor/photoLibrary'
import { TrashGrid } from './TrashGrid'
import { TrashThumbnailQueue } from '../../editor/trashThumbnailQueue'
import { useEditorStatus } from '../../editor/editorContext'
import {
  emptyTrash,
  listTrashEntries,
  notifyPhotoRestored,
  permanentlyDeleteTrashEntry,
  restoreTrashEntry,
  trashErrorMessage,
  type TrashEntry,
  type TrashProgress,
} from '../../editor/trash'

export interface TrashBulkRequest {
  id: number
  action: 'delete'
}

type PendingDelete = { kind: 'entry'; entry: TrashEntry } | { kind: 'all' } | null

interface TrashPanelProps {
  opened: boolean
  bulkRequest: TrashBulkRequest | null
  onRestoreAll: () => void
  restoringAll: boolean
  onBulkActionHandled: () => void
}

export function TrashPanel({ opened, bulkRequest, onBulkActionHandled, onRestoreAll, restoringAll }: TrashPanelProps) {
  const { t } = useTranslation(['common'])
  const { trashCount, refreshTrashCount } = useEditorStatus()
  const [entries, setEntries] = useState<TrashEntry[]>([])
  const [thumbnails] = useState(() => new TrashThumbnailQueue((entry) => photoThumbnail({
    path: entry.storedPath, name: entry.originalName, isRaw: isRawPhotoName(entry.originalName), ratings: [],
  }, true)))
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [restoreProgress, setRestoreProgress] = useState<TrashProgress | null>(null)
  const [emptying, setEmptying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pendingDelete, setPendingDelete] = useState<PendingDelete>(null)
  const refreshGeneration = useRef(0)
  const handledBulkRequest = useRef<TrashBulkRequest | null>(null)

  const refresh = useCallback(async () => {
    const generation = ++refreshGeneration.current
    setLoading(true)
    setError(null)
    // Revalidate URLs through the shared photo-library cache on reopen/refresh.
    // Single-item mutations keep this queue and its current thumbnail cache.
    thumbnails.reset()
    try {
      const next = await listTrashEntries()
      if (generation === refreshGeneration.current) setEntries(next)
    } catch {
      if (generation === refreshGeneration.current) setError(t('trash.loadError'))
    } finally {
      if (generation === refreshGeneration.current) setLoading(false)
    }
  }, [t, thumbnails])

  useEffect(() => {
    if (opened && !restoringAll) void refresh()
    else refreshGeneration.current++
    return () => { refreshGeneration.current++ }
  }, [opened, refresh, restoringAll])

  const restore = async (entry: TrashEntry) => {
    if (busyId !== null || emptying || restoringAll) return
    setRestoreProgress({ completed: 0, total: 1, failed: 0 })
    setBusyId(entry.id)
    setError(null)
    try {
      const restored = await restoreTrashEntry(entry.id)
      setRestoreProgress({ completed: 1, total: 1, failed: 0 })
      setEntries((current) => current.filter((item) => item.id !== entry.id))
      await refreshTrashCount()
      notifyPhotoRestored(restored)
    } catch (error) {
      setError(`${t('trash.restoreError', { name: entry.originalName })} ${trashErrorMessage(error)}`)
    } finally {
      setBusyId(null)
      setRestoreProgress(null)
    }
  }

  useEffect(() => {
    if (bulkRequest === null || handledBulkRequest.current === bulkRequest) return
    handledBulkRequest.current = bulkRequest
    setPendingDelete({ kind: 'all' })
    onBulkActionHandled()
  }, [bulkRequest, onBulkActionHandled])

  const confirmPermanentDelete = async () => {
    if (pendingDelete === null || restoringAll) return
    if (pendingDelete.kind === 'all' && entries.some((entry) => entry.recoveryRequired)) {
      setError(t('trash.recoveryRequired'))
      return
    }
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
    <Stack gap="sm" p="xs" style={{ height: '70vh', minHeight: 320, maxHeight: '70vh' }}>
      {restoreProgress && <TrashOperationProgress progress={restoreProgress} />}
      <Group justify="space-between">
        <Group gap="xs">
          <Badge size="sm" variant="light">{trashCount}</Badge>
          <Text size="sm" c="dimmed">{t('trash.itemCount', { count: trashCount })}</Text>
        </Group>
        <Group gap={4}>
          <Button size="compact-sm" variant="light" leftSection={<IconRefresh size={14} />}
            onClick={onRestoreAll} loading={restoringAll}
            disabled={entries.length === 0 || loading || busyId !== null || emptying || pendingDelete !== null}>
            {t('trash.restoreAll')}
          </Button>
          <Button size="compact-sm" variant="subtle" leftSection={<IconRefresh size={14} />} onClick={() => void refresh()} loading={loading} disabled={restoringAll || busyId !== null || emptying}>
            {t('trash.refresh')}
          </Button>
          <Button size="compact-sm" color="red" variant="light" leftSection={<IconTrashX size={14} />} onClick={() => setPendingDelete({ kind: 'all' })} disabled={entries.length === 0 || loading || restoringAll || busyId !== null || emptying || entries.some((entry) => entry.recoveryRequired)}>
            {t('trash.emptyAction')}
          </Button>
        </Group>
      </Group>

      <TrashPerformanceControls />
      {error && <Alert color="red" title={t('trash.errorTitle')}>{error}</Alert>}

      {loading ? (
        <Text size="sm" c="dimmed">{t('trash.loading')}</Text>
      ) : entries.length === 0 ? (
        <Text size="sm" c="dimmed">{t('trash.empty')}</Text>
      ) : (
        <TrashGrid entries={entries} enabled={opened && !restoringAll && !emptying}
          disabled={busyId !== null || emptying || restoringAll} busyId={busyId} thumbnails={thumbnails}
          onRestore={(entry) => void restore(entry)} onDelete={(entry) => setPendingDelete({ kind: 'entry', entry })} />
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
