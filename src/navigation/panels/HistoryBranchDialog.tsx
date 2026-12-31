import { useState } from 'react'
import { Button, Group, Modal, Stack, TextInput } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditor } from '../../editor/editorContext'
import { MAX_BRANCH_NAME_LENGTH } from '../../editor/editorHistory'
import { historyBranchLabel } from '../../editor/historyBranchLabels'

export interface BranchDialogAction { type: 'rename' | 'delete'; id: string }
export function HistoryBranchDialog({ action, onClose }: { action: BranchDialogAction; onClose: () => void }) {
  const { t } = useTranslation(['common'])
  const { historyBranches, activeHistoryBranchId, renameHistoryBranch, deleteHistoryBranch } = useEditor()
  const branch = historyBranches.find((item) => item.id === action.id)
  const [name, setName] = useState(branch ? historyBranchLabel(branch, t) : '')
  if (!branch) return null
  const label = historyBranchLabel(branch, t)
  if (action.type === 'delete') {
    const index = historyBranches.findIndex((item) => item.id === branch.id)
    const remaining = historyBranches.filter((item) => item.id !== branch.id)
    if (!remaining.length) return null
    const replacement = remaining[Math.max(0, index - 1)]
    const message = t('history.deleteBranchMessage', { name: label })
      + (activeHistoryBranchId === branch.id ? `\n\n${t('history.deleteActiveBranch', { name: historyBranchLabel(replacement, t) })}` : '')
    return <ConfirmDialog
      opened onClose={onClose}
      onConfirm={() => { deleteHistoryBranch(branch.id); onClose() }}
      title={t('history.deleteBranch')} message={message}
      confirmLabel={t('history.deleteBranch')} confirmColor="red"
    />
  }
  const trimmed = name.trim()
  return <Modal opened onClose={onClose} title={t('history.renameBranch')} centered
    closeButtonProps={{ 'aria-label': t('confirm.cancel') }}>
    <form onSubmit={(event) => {
      event.preventDefault()
      if (!trimmed || trimmed.length > MAX_BRANCH_NAME_LENGTH) return
      renameHistoryBranch(branch.id, trimmed)
      onClose()
    }}>
      <Stack>
        <TextInput autoFocus label={t('history.branchName')} value={name} maxLength={MAX_BRANCH_NAME_LENGTH}
          onChange={(event) => setName(event.currentTarget.value)} />
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('confirm.cancel')}</Button>
          <Button type="submit" disabled={!trimmed || trimmed.length > MAX_BRANCH_NAME_LENGTH}>{t('history.saveBranchName')}</Button>
        </Group>
      </Stack>
    </form>
  </Modal>
}
