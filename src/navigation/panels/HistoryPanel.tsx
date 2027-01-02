import { useMemo, useState } from 'react'
import { ActionIcon, Badge, Button, Group, Menu, Stack, Text, Title, Tooltip, UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { CaretLeftIcon, CaretRightIcon, DotsThreeIcon, GitBranchIcon, PencilSimpleIcon, TrashIcon, XIcon } from '@phosphor-icons/react'
import { usePreferences } from '../../preferences/PreferencesProvider'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditor } from '../../editor/editorContext'
import { buildHistoryGraph } from '../../editor/historyGraph'
import { formatHistoryChange } from '../../editor/historyLabels'
import { historyBranchLabel } from '../../editor/historyBranchLabels'
import { HistoryBranchDialog, type BranchDialogAction } from './HistoryBranchDialog'
import { HistoryMergeDialog } from './HistoryMergeDialog'
import classes from '../styles/HistoryPanel.module.css'
const ROW_HEIGHT = 64, LANE_WIDTH = 18
const COLORS = ['blue', 'orange', 'teal', 'grape', 'pink', 'cyan', 'lime']
const color = (number: number) => `var(--mantine-color-${COLORS[(number - 1) % COLORS.length]}-6)`

export function HistoryPanel({ onClose }: { onClose?: () => void } = {}) {
  const { t } = useTranslation(['common'])
  const { preferences, setExplorerPosition } = usePreferences()
  const { image, historyEntries, historyBranches, activeHistoryBranchId, switchHistoryBranch, jumpToHistoryNode,
    activeHistoryId, deleteHistoryEntry, canMergeHistory, createHistoryBranch, canCreateHistoryBranch,
    resetHistory, canResetHistory } = useEditor()
  const [branchAction, setBranchAction] = useState<BranchDialogAction | null>(null)
  const [mergeOpened, setMergeOpened] = useState(false)
  const [resetOpened, setResetOpened] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; branchId: string } | null>(null)
  const nodes = useMemo(() => buildHistoryGraph(historyBranches), [historyBranches])
  const rows = new Map(nodes.map((node, i) => [node.id, { node, y: i * ROW_HEIGHT + ROW_HEIGHT / 2 }]))
  const graphWidth = 28 + Math.max(0, historyBranches.length - 1) * LANE_WIDTH
  const activeIndex = historyEntries.findIndex((e) => e.id === activeHistoryId)
  const x = (lane: number) => 14 + lane * LANE_WIDTH
  const chooseBranch = (ids: string[]) => ids.includes(activeHistoryBranchId) ? activeHistoryBranchId : ids[0]
  
  return <Stack gap="sm">
    <Group gap="xs" wrap="nowrap">
      <Title order={5} style={{ flex: 1 }}>{t('nav.history')}</Title>
      {onClose && <>
        <Tooltip label={t('settings.left')} withArrow>
          <ActionIcon size="sm" variant="subtle" aria-label={t('settings.left')}
            aria-pressed={preferences.explorerPosition === 'left'} onClick={() => setExplorerPosition('left')}>
            <CaretLeftIcon size={15} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('settings.right')} withArrow>
          <ActionIcon size="sm" variant="subtle" aria-label={t('settings.right')}
            aria-pressed={preferences.explorerPosition === 'right'} onClick={() => setExplorerPosition('right')}>
            <CaretRightIcon size={15} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('history.closePanel')} withArrow>
          <ActionIcon size="sm" variant="subtle" aria-label={t('history.closePanel')} onClick={onClose}>
            <XIcon size={15} />
          </ActionIcon>
        </Tooltip>
      </>}
    </Group>
    {image === null ? <Text size="sm" c="dimmed">{t('history.empty')}</Text> : <Stack gap="xs">
      <Group gap={6} role="group" aria-label={t('history.variants')}>
        {historyBranches.map((branch) => <Group key={branch.id} gap={0} wrap="nowrap" className={classes.branchControls}>
          <UnstyledButton className={classes.branchButton} aria-pressed={branch.id === activeHistoryBranchId}
            title={t('history.openBranchTip', { name: historyBranchLabel(branch, t) })} style={{ borderColor: color(branch.number) }}
            onClick={() => { setPendingDelete(null); switchHistoryBranch(branch.id) }}>
            <span className={classes.branchDot} style={{ background: color(branch.number) }} />
            <span className={classes.branchName}>{historyBranchLabel(branch, t)}</span>
          </UnstyledButton>
          <Menu position="bottom-end" withinPortal>
            <Menu.Target><ActionIcon size="sm" variant="subtle" color="gray" aria-label={t('history.branchActions', { name: historyBranchLabel(branch, t) })}>
              <DotsThreeIcon size={16} />
            </ActionIcon></Menu.Target>
            <Menu.Dropdown>
              <Menu.Item leftSection={<PencilSimpleIcon size={14} />} onClick={() => setBranchAction({ type: 'rename', id: branch.id })}>{t('history.renameBranch')}</Menu.Item>
              <Menu.Item color="red" leftSection={<TrashIcon size={14} />} disabled={historyBranches.length <= 1}
                onClick={() => setBranchAction({ type: 'delete', id: branch.id })}>{t('history.deleteBranch')}</Menu.Item>
              {historyBranches.length <= 1 && <Menu.Label>{t('history.keepOneBranch')}</Menu.Label>}
            </Menu.Dropdown>
          </Menu>
        </Group>)}
      </Group>
      <Tooltip label={historyBranches.length < 2 ? t('history.mergeNeedsBranches') : !canMergeHistory ? t('history.mergePending') : t('history.mergeTitle')} withArrow>
        <div><Button fullWidth size="xs" variant="light" disabled={historyBranches.length < 2 || !canMergeHistory}
          onClick={() => setMergeOpened(true)}>{t('history.mergeTitle')}</Button></div>
      </Tooltip>
      <Button fullWidth size="xs" variant="subtle" color="red" disabled={!canResetHistory}
        onClick={() => setResetOpened(true)}>{t('history.resetHistory')}</Button>
      <Text size="xs" c="dimmed">{t('history.branchHint')}</Text>
      <div className={classes.treeScroll}><div className={classes.tree} style={{ minWidth: graphWidth + 180 }}>
        <svg className={classes.connections} width={graphWidth} height={nodes.length * ROW_HEIGHT} aria-hidden="true" data-testid="history-connections">
          {nodes.map((node) => {
            if (node.parentId === null) return null
            const parent = rows.get(node.parentId)!, y = rows.get(node.id)!.y, px = x(parent.node.lane), nx = x(node.lane)
            return <path key={node.id} data-parent={node.parentId} data-child={node.id}
              d={px === nx ? `M ${px} ${parent.y} V ${y}` : `M ${px} ${parent.y} C ${nx} ${parent.y}, ${nx} ${parent.y + 8}, ${nx} ${parent.y + 20} V ${y}`}
              fill="none" stroke={color(historyBranches[node.lane].number)} strokeWidth={2} />
          })}
          {nodes.map((node) => {
            const merge = node.entry.merge
            if (!merge) return null
            const source = nodes.find((n) => n.entry.id === merge.sourceEntryId && n.branchIds.includes(merge.sourceBranchId))
            if (!source) return null
            const sy = rows.get(source.id)!.y, ty = rows.get(node.id)!.y
            return <path key={`merge-${node.id}`} data-merge="true"
              d={`M ${x(source.lane)} ${sy} C ${graphWidth} ${sy}, ${graphWidth} ${ty}, ${x(node.lane)} ${ty}`}
              fill="none" stroke={color(historyBranches[source.lane].number)} strokeWidth={2} strokeDasharray="4 3" />
          })}
          {nodes.map((node) => {
            const active = node.branchIds.includes(activeHistoryBranchId) && node.entry.id === activeHistoryId
            return <circle key={node.id} cx={x(node.lane)} cy={rows.get(node.id)!.y} r={active ? 7 : 5}
              fill={active || node.tips.length ? color(historyBranches[node.lane].number) : 'var(--mantine-color-body)'}
              stroke={color(historyBranches[node.lane].number)} strokeWidth={2} />
          })}
        </svg>
        <div role="list" aria-label={t('history.tree')}>
          {nodes.map((node) => {
            const onActiveBranch = node.branchIds.includes(activeHistoryBranchId), active = onActiveBranch && node.entry.id === activeHistoryId
            const index = onActiveBranch ? historyEntries.findIndex((e) => e.id === node.entry.id) : -1
            const future = onActiveBranch && index > activeIndex, branchId = chooseBranch(node.branchIds)
            const branch = historyBranches.find((b) => b.id === branchId)!, label = formatHistoryChange(node.entry, t), variant = historyBranchLabel(branch, t)
            return <div key={node.id} role="listitem" data-active={active || undefined}
              className={`${classes.entry} ${future || !onActiveBranch ? classes.future : ''}`}
              style={{ height: ROW_HEIGHT, paddingLeft: graphWidth + 4 }}>
              <UnstyledButton className={classes.jumpButton} onClick={() => { setPendingDelete(null); jumpToHistoryNode(branchId, node.entry.id) }}
                aria-current={active ? 'step' : undefined} aria-label={t('history.treeStep', { step: label, variant })}
                title={[label, ...node.entry.changes.map((c) => formatHistoryChange(c, t))].join('\n')}>
                <Text component="span" size="sm" fw={active ? 600 : 400} truncate="end" className={classes.label}>{label}</Text>
                <Group gap={4} wrap="nowrap" className={classes.details}>
                  {node.tips.map((id) => {
                    const tip = historyBranches.find((b) => b.id === id)!
                    return <Badge key={id} size="xs" variant="light" color={COLORS[(tip.number - 1) % COLORS.length]}>{historyBranchLabel(tip, t)}</Badge>
                  })}
                  {active && <Text component="span" size="xs">{t('history.active')}</Text>}
                  {future && <Text component="span" size="xs">{t('history.redoStep')}</Text>}
                </Group>
              </UnstyledButton>
              <Tooltip label={t('history.createBranch')} withArrow>
                <ActionIcon size="sm" variant="subtle" color="blue" disabled={!canCreateHistoryBranch}
                  aria-label={t('history.createBranchAt', { step: label, variant })}
                  onClick={() => { setPendingDelete(null); createHistoryBranch(branchId, node.entry.id) }}><GitBranchIcon size={15} /></ActionIcon>
              </Tooltip>
              {onActiveBranch && index > 0 && <Tooltip label={t('history.deleteEntry')} withArrow>
                <ActionIcon className={classes.deleteButton} size="sm" variant="subtle" color="gray" aria-label={t('history.deleteEntry')}
                  onClick={() => node.entry.id === activeHistoryId ? setPendingDelete({ id: node.entry.id, branchId }) : deleteHistoryEntry(node.entry.id)}><TrashIcon size={14} /></ActionIcon>
              </Tooltip>}
            </div>
          })}
        </div>
      </div></div>
    </Stack>}
    {branchAction && image !== null && <HistoryBranchDialog key={`${branchAction.type}-${branchAction.id}`} action={branchAction} onClose={() => setBranchAction(null)} />}
    {mergeOpened && image !== null && <HistoryMergeDialog key={`${activeHistoryBranchId}-${activeHistoryId}-${historyBranches.map((b) => b.entries[b.entries.length - 1].id).join(':')}`} onClose={() => setMergeOpened(false)} />}
    <ConfirmDialog opened={resetOpened && image !== null} onClose={() => setResetOpened(false)}
      onConfirm={() => { resetHistory(); setResetOpened(false); setPendingDelete(null); setBranchAction(null); setMergeOpened(false) }}
      title={t('history.resetHistory')} message={t('history.resetHistoryMessage')}
      confirmLabel={t('history.resetHistory')} confirmColor="red" />
    <ConfirmDialog opened={pendingDelete !== null} onClose={() => setPendingDelete(null)}
      onConfirm={() => { if (pendingDelete?.branchId === activeHistoryBranchId) deleteHistoryEntry(pendingDelete.id); setPendingDelete(null) }}
      title={t('history.deleteActiveTitle')} message={t('history.deleteActiveMessage')} confirmColor="red" />
  </Stack>
}
