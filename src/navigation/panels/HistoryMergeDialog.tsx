import { useState } from 'react'
import { Alert, Button, Group, Modal, Radio, Select, Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { useEditor } from '../../editor/editorContext'
import { historyBranchLabel } from '../../editor/historyBranchLabels'
import { adjustmentChange } from '../../editor/historyDiff'
import { formatHistoryChange } from '../../editor/historyLabels'
import type { MergeConflict, MergeResolutions } from '../../editor/historyMerge'

export function HistoryMergeDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(['common'])
  const { historyBranches, activeHistoryBranchId, previewHistoryMerge, mergeHistoryBranch, canMergeHistory, canRedo } = useEditor()
  const [sourceId, setSourceId] = useState<string | null>(null)
  const [resolutions, setResolutions] = useState<MergeResolutions>({})
  const source = historyBranches.find((branch) => branch.id === sourceId)
  const plan = source && sourceId !== activeHistoryBranchId ? previewHistoryMerge(source.id) : null
  const target = historyBranches.find((branch) => branch.id === activeHistoryBranchId)!
  const conflictLabel = (conflict: MergeConflict) => conflict.id.startsWith('adjustment.')
    ? formatHistoryChange({ ...adjustmentChange(conflict.id.slice(11), 0), labelKey: 'history.mergeAdjustment', labelParams: {} }, t)
    : t(conflict.labelKey, { subject: conflict.subjectKey ? t(conflict.subjectKey) : '' })
  const detail = (conflict: MergeConflict, side: 'target' | 'source') => {
    if (conflict.id.startsWith('adjustment.')) {
      return formatHistoryChange(adjustmentChange(conflict.id.slice(11), conflict[side] as number), t)
    }
    if (conflict.id.startsWith('curve.')) {
      return (conflict[side] as { x: number; y: number }[]).map((p) => `${p.x} → ${p.y}`).join(' · ')
    }
    return (side === 'target' ? conflict.targetChanges : conflict.sourceChanges)?.map((change) => formatHistoryChange(change, t)).join('; ') ?? ''
  }
  const ready = canMergeHistory && plan && !plan.alreadyMerged
    && plan.conflicts.every(({ id }) => resolutions[id] === 'target' || resolutions[id] === 'source')
  return (
    <Modal opened onClose={onClose} title={t('history.mergeTitle')} size="lg" centered closeButtonProps={{ 'aria-label': t('confirm.cancel') }}>
      <Stack>
        <Text size="sm">{t('history.mergeDescription', { target: historyBranchLabel(target, t) })}</Text>
        <Select
          label={t('history.mergeSource')}
          placeholder={t('history.mergeSelect')}
          data={historyBranches.filter((branch) => branch.id !== activeHistoryBranchId).map((branch) => ({
            value: branch.id, label: historyBranchLabel(branch, t),
          }))}
          value={sourceId}
          onChange={(id) => { setSourceId(id); setResolutions({}) }}
        />
        {canRedo && <Alert color="blue">{t('history.mergeFork')}</Alert>}
        {!canMergeHistory && <Alert color="yellow">{t('history.mergePending')}</Alert>}
        {source && !plan && <Alert color="yellow">{t('history.mergeUnavailable')}</Alert>}
        {plan?.alreadyMerged && <Alert color="blue">{t('history.mergeAlready')}</Alert>}
        {plan && !plan.alreadyMerged && (plan.conflicts.length ? (
          <Stack gap="sm">
            <Text size="sm">{t('history.mergeConflicts', { count: plan.conflicts.length })}</Text>
            {plan.conflicts.map((conflict) => (
              <Radio.Group
                key={conflict.id}
                label={conflictLabel(conflict)}
                value={resolutions[conflict.id] ?? ''}
                onChange={(value) => setResolutions((current) => ({ ...current, [conflict.id]: value as 'target' | 'source' }))}
              >
                <Stack gap="xs" mt={6}>
                  <Radio value="target" label={t('history.mergeKeepTarget')} description={detail(conflict, 'target')} />
                  <Radio value="source" label={t('history.mergeUseSource')} description={detail(conflict, 'source')} />
                </Stack>
              </Radio.Group>
            ))}
          </Stack>
        ) : <Alert color="teal">{t('history.mergeClean')}</Alert>)}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>{t('confirm.cancel')}</Button>
          <Button disabled={!ready} onClick={() => {
            if (ready && plan) { mergeHistoryBranch(plan, resolutions); onClose() }
          }}>{t('history.mergeApply')}</Button>
        </Group>
      </Stack>
    </Modal>
  )
}
