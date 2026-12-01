import { useState } from 'react'
import {
  ActionIcon,
  Group,
  Paper,
  Stack,
  Text,
  Title,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { TrashIcon } from '@phosphor-icons/react'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditor } from '../../editor/editorContext'
import { formatHistoryChange } from '../../editor/historyLabels'
import classes from '../styles/HistoryPanel.module.css'

/**
 * Session history for the open photo.
 *
 * The timeline comes straight from `historyEntries`: one row per checkpoint,
 * not one row per low-level change. When a commit produced several independent
 * changes (say a crop plus a rotation), the row summarises them and lists them
 * underneath; intentionally collapsed commits such as a preset stay a single
 * row.
 *
 * Entries after the active one are the redo branch. They are shown — that is
 * what makes redo discoverable — but dimmed, because they are not applied to
 * the image. Deleting an entry only removes a step from the record; the photo
 * changes only when the deleted step is the current one.
 */
export function HistoryPanel() {
  const { t } = useTranslation(['common'])
  const {
    image,
    historyEntries,
    activeHistoryId,
    deleteHistoryEntry,
    jumpToHistory,
  } = useEditor()
  const [pendingDelete, setPendingDelete] = useState<string | null>(null)
  const activeIndex = historyEntries.findIndex((entry) => entry.id === activeHistoryId)

  const requestDelete = (id: string) => {
    if (id === activeHistoryId) {
      // Deleting the current step is the one case that changes the photo.
      setPendingDelete(id)
      return
    }
    deleteHistoryEntry(id)
  }

  return (
    <Stack gap="sm">
      <Title order={5}>{t('nav.history')}</Title>

      {image === null ? (
        <Text size="sm" c="dimmed">
          {t('history.empty')}
        </Text>
      ) : (
        <Stack gap="xs" role="list">
          {historyEntries.map((entry, index) => {
            const active = index === activeIndex
            const future = activeIndex !== -1 && index > activeIndex
            return (
              <Paper
                key={entry.id}
                role="listitem"
                aria-current={active ? 'true' : undefined}
                className={`${classes.entry} ${future ? classes.future : ''}`}
                withBorder
                p="xs"
                radius="sm"
                bg={active ? 'var(--mantine-color-default-hover)' : undefined}
              >
                <Group justify="space-between" wrap="nowrap" gap="xs" align="flex-start">
                  <UnstyledButton
                    className={classes.jumpButton}
                    onClick={() => jumpToHistory(entry.id)}
                    aria-current={active ? 'true' : undefined}
                    aria-label={t('history.jumpTo')}
                  >
                    <Text component="span" size="sm" fw={active ? 600 : 400} style={{ display: 'block' }}>
                      {formatHistoryChange(entry, t)}
                    </Text>
                    {entry.changes.length > 1 && (
                      <Text component="span" size="xs" c="dimmed" style={{ display: 'block', marginTop: 4 }}>
                        {entry.changes.map((change, changeIndex) => (
                          <Text
                            key={`${entry.id}-${changeIndex}`}
                            component="span"
                            size="xs"
                            c="dimmed"
                            style={{ display: 'block' }}
                          >
                            · {formatHistoryChange(change, t)}
                          </Text>
                        ))}
                      </Text>
                    )}
                  </UnstyledButton>
                  {index > 0 && (
                    <Tooltip label={t('history.deleteEntry')} withArrow>
                      <ActionIcon
                        className={classes.deleteButton}
                        variant="subtle"
                        color="gray"
                        size="sm"
                        aria-label={t('history.deleteEntry')}
                        onClick={() => requestDelete(entry.id)}
                      >
                        <TrashIcon size={14} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                </Group>
              </Paper>
            )
          })}
        </Stack>
      )}

      <ConfirmDialog
        opened={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete !== null) deleteHistoryEntry(pendingDelete)
          setPendingDelete(null)
        }}
        title={t('history.deleteActiveTitle')}
        message={t('history.deleteActiveMessage')}
        confirmColor="red"
      />
    </Stack>
  )
}
