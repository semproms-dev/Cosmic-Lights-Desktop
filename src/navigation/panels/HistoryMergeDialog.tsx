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
  const source = historyBranches.find((b) => b.id === sourceId)
  const plan = source && sourceId !== activeHistoryBranchId ? previewHistoryMerge(source.id) : null
  const target = historyBranches.find((b) => b.id === activeHistoryBranchId)!
  const label = (c: MergeConflict) => c.id.startsWith('adjustment.')
    ? formatHistoryChange({ ...adjustmentChange(c.id.slice(11), 0), labelKey: 'history.mergeAdjustment', labelParams: {} }, t)
    : t(c.labelKey, { subject: c.subjectKey ? t(c.subjectKey) : '' })
  const detail = (c: MergeConflict, side: 'target' | 'source') => {
    if (c.id.startsWith('adjustment.')) return formatHistoryChange(adjustmentChange(c.id.slice(11), c[side] as number), t)
    if (c.id.startsWith('curve.')) return (c[side] as { x: number; y: number }[]).map((p) => `${p.x} → ${p.y}`).join(' · ')
    return (side === 'target' ? c.targetChanges : c.sourceChanges)?.map((v) => formatHistoryChange(v, t)).join('; ') ?? ''
  }
  const ready = canMergeHistory && plan && !plan.alreadyMerged
    && plan.conflicts.every(({ id }) => resolutions[id] === 'target' || resolutions[id] === 'source')
  return <Modal opened onClose={onClose} title={t('history.mergeTitle')} centered size="lg" closeButtonProps={{ 'aria-label': t('confirm.cancel') }}>
    <Stack>
      <Text size="sm">{t('history.mergeDescription', { target: historyBranchLabel(target, t) })}</Text>
      <Select label={t('history.mergeSource')} placeholder={t('history.mergeSelect')} value={sourceId}
        data={historyBranches.filter((b) => b.id !== activeHistoryBranchId).map((b) => ({ value: b.id, label: historyBranchLabel(b, t) }))}
        onChange={(id) => { setSourceId(id); setResolutions({}) }} />
      {canRedo && <Alert color="blue">{t('history.mergeFork')}</Alert>}
      {!canMergeHistory && <Alert color="yellow">{t('history.mergePending')}</Alert>}
      {source && !plan && <Alert color="yellow">{t('history.mergeUnavailable')}</Alert>}
      {plan?.alreadyMerged && <Alert color="blue">{t('history.mergeAlready')}</Alert>}
      {plan && !plan.alreadyMerged && (plan.conflicts.length ? <Stack gap="sm">
        <Text size="sm">{t('history.mergeConflicts', { count: plan.conflicts.length })}</Text>
        {plan.conflicts.map((c) => <Radio.Group key={c.id} label={label(c)} value={resolutions[c.id] ?? ''}
          onChange={(value) => setResolutions((current) => ({ ...current, [c.id]: value as 'target' | 'source' }))}>
          <Stack gap="xs" mt={6}>
            <Radio value="target" label={t('history.mergeKeepTarget')} description={detail(c, 'target')} />
            <Radio value="source" label={t('history.mergeUseSource')} description={detail(c, 'source')} />
          </Stack>
        </Radio.Group>)}
      </Stack> : <Alert color="teal">{t('history.mergeClean')}</Alert>)}
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>{t('confirm.cancel')}</Button>
        <Button disabled={!ready} onClick={() => { if (ready && plan) { mergeHistoryBranch(plan, resolutions); onClose() } }}>{t('history.mergeApply')}</Button>
      </Group>
    </Stack>
  </Modal>
}
