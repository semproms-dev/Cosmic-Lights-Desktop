import { useMemo, useState } from 'react'
import { ActionIcon, Badge, Button, Group, Menu, Stack, Text, Title, Tooltip, UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { DotsThreeIcon, GitBranchIcon, PencilSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditor } from '../../editor/editorContext'
import { buildHistoryGraph } from '../../editor/historyGraph'
import { formatHistoryChange } from '../../editor/historyLabels'
import { historyBranchLabel } from '../../editor/historyBranchLabels'
import { HistoryBranchDialog, type BranchDialogAction } from './HistoryBranchDialog'
import { HistoryMergeDialog } from './HistoryMergeDialog'
import classes from '../styles/HistoryPanel.module.css'

const ROW_HEIGHT = 64
const LANE_WIDTH = 18
const COLORS = ['blue', 'orange', 'teal', 'grape', 'pink', 'cyan', 'lime']
const branchColor = (number: number) => `var(--mantine-color-${COLORS[(number - 1) % COLORS.length]}-6)`

/** Common steps appear once; each fork has its own colored connected lane. */
export function HistoryPanel() {
  const { t } = useTranslation(['common'])
  const {
    image, historyEntries, historyBranches, activeHistoryBranchId,
    switchHistoryBranch, jumpToHistoryNode, activeHistoryId, deleteHistoryEntry, canMergeHistory, createHistoryBranch, canCreateHistoryBranch,
  } = useEditor()
  const [branchAction, setBranchAction] = useState<BranchDialogAction | null>(null)
  const [mergeOpened, setMergeOpened] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<{ id: string; branchId: string } | null>(null)
  const nodes = useMemo(() => buildHistoryGraph(historyBranches), [historyBranches])
  const rows = new Map(nodes.map((node, index) => [node.id, { node, y: index * ROW_HEIGHT + ROW_HEIGHT / 2 }]))
  const graphWidth = 28 + Math.max(0, historyBranches.length - 1) * LANE_WIDTH
  const activeIndex = historyEntries.findIndex((entry) => entry.id === activeHistoryId)
  const x = (lane: number) => 14 + lane * LANE_WIDTH
  const chooseBranch = (ids: string[]) => ids.includes(activeHistoryBranchId) ? activeHistoryBranchId : ids[0]

  const requestDelete = (id: string) => {
    if (id === activeHistoryId) {
      setPendingDelete({ id, branchId: activeHistoryBranchId })
    } else {
      deleteHistoryEntry(id)
    }
  }

  return (
    <Stack gap="sm">
      <Title order={5}>{t('nav.history')}</Title>
      {image === null ? (
        <Text size="sm" c="dimmed">{t('history.empty')}</Text>
      ) : (
        <Stack gap="xs">
          <Group gap={6} role="group" aria-label={t('history.variants')}>
            {historyBranches.map((branch) => (
              <Group key={branch.id} gap={0} wrap="nowrap" className={classes.branchControls}>
                <UnstyledButton
                  className={classes.branchButton}
                  aria-pressed={branch.id === activeHistoryBranchId}
                  style={{ borderColor: branchColor(branch.number) }}
                  title={historyBranchLabel(branch, t)}
                  onClick={() => {
                    setPendingDelete(null)
                    switchHistoryBranch(branch.id)
                  }}
                >
                  <span className={classes.branchDot} style={{ background: branchColor(branch.number) }} />
                  <span className={classes.branchName}>{historyBranchLabel(branch, t)}</span>
                </UnstyledButton>
                <Menu position="bottom-end" withinPortal>
                  <Menu.Target>
                    <ActionIcon size="sm" variant="subtle" color="gray"
                      aria-label={t('history.branchActions', { name: historyBranchLabel(branch, t) })}>
                      <DotsThreeIcon size={16} />
                    </ActionIcon>
                  </Menu.Target>
                  <Menu.Dropdown>
                    <Menu.Item leftSection={<PencilSimpleIcon size={14} />}
                      onClick={() => setBranchAction({ type: 'rename', id: branch.id })}>
                      {t('history.renameBranch')}
                    </Menu.Item>
                    <Menu.Item color="red" leftSection={<TrashIcon size={14} />}
                      disabled={historyBranches.length <= 1}
                      onClick={() => setBranchAction({ type: 'delete', id: branch.id })}>
                      {t('history.deleteBranch')}
                    </Menu.Item>
                    {historyBranches.length <= 1 && <Menu.Label>{t('history.keepOneBranch')}</Menu.Label>}
                  </Menu.Dropdown>
                </Menu>
              </Group>
            ))}
          </Group>
          <Tooltip label={historyBranches.length < 2 ? t('history.mergeNeedsBranches')
            : !canMergeHistory ? t('history.mergePending') : t('history.mergeTitle')} withArrow>
            <div>
              <Button fullWidth size="xs" variant="light" disabled={historyBranches.length < 2 || !canMergeHistory}
                onClick={() => setMergeOpened(true)}>
                {t('history.mergeTitle')}
              </Button>
            </div>
          </Tooltip>
          <Text size="xs" c="dimmed">{t('history.branchHint')}</Text>
          <div className={classes.treeScroll}>
            <div className={classes.tree} style={{ minWidth: graphWidth + 180 }}>
              <svg
                className={classes.connections}
                width={graphWidth}
                height={nodes.length * ROW_HEIGHT}
                aria-hidden="true"
                data-testid="history-connections"
              >
                {nodes.map((node) => {
                  if (node.parentId === null) return null
                  const parent = rows.get(node.parentId)!
                  const y = rows.get(node.id)!.y
                  const px = x(parent.node.lane)
                  const nx = x(node.lane)
                  const color = branchColor(historyBranches[node.lane].number)
                  const bend = Math.min(parent.y + 20, y)
                  return (
                    <path
                      key={node.id}
                      data-parent={node.parentId}
                      data-child={node.id}
                      d={px === nx ? `M ${px} ${parent.y} V ${y}`
                        : `M ${px} ${parent.y} C ${nx} ${parent.y}, ${nx} ${parent.y + 8}, ${nx} ${bend} V ${y}`}
                      fill="none"
                      stroke={color}
                      strokeWidth={2}
                    />
                  )
                })}
                {nodes.map((node) => {
                  const merge = node.entry.merge
                  if (!merge) return null
                  const source = nodes.find((item) => item.entry.id === merge.sourceEntryId && item.branchIds.includes(merge.sourceBranchId))
                  if (!source) return null
                  const sy = rows.get(source.id)!.y
                  const ty = rows.get(node.id)!.y
                  return <path
                    key={`merge-${node.id}`} data-merge="true"
                    d={`M ${x(source.lane)} ${sy} C ${graphWidth} ${sy}, ${graphWidth} ${ty}, ${x(node.lane)} ${ty}`}
                    fill="none" stroke={branchColor(historyBranches[source.lane].number)}
                    strokeWidth={2} strokeDasharray="4 3"
                  />
                })}
                {nodes.map((node) => {
                  const active = node.branchIds.includes(activeHistoryBranchId) && node.entry.id === activeHistoryId
                  return (
                    <circle
                      key={node.id}
                      cx={x(node.lane)} cy={rows.get(node.id)!.y}
                      r={active ? 7 : 5}
                      fill={active || node.tips.length ? branchColor(historyBranches[node.lane].number) : 'var(--mantine-color-body)'}
                      stroke={branchColor(historyBranches[node.lane].number)}
                      strokeWidth={2}
                    />
                  )
                })}
              </svg>
              <div role="list" aria-label={t('history.tree')}>
                {nodes.map((node) => {
                  const onActiveBranch = node.branchIds.includes(activeHistoryBranchId)
                  const active = onActiveBranch && node.entry.id === activeHistoryId
                  const index = onActiveBranch ? historyEntries.findIndex((entry) => entry.id === node.entry.id) : -1
                  const future = onActiveBranch && index > activeIndex
                  const branchId = chooseBranch(node.branchIds)
                  const branch = historyBranches.find((item) => item.id === branchId)!
                  const label = formatHistoryChange(node.entry, t)
                  const variant = historyBranchLabel(branch, t)
                  return (
                    <div
                      key={node.id} role="listitem"
                      className={`${classes.entry} ${future || !onActiveBranch ? classes.future : ''}`}
                      data-active={active || undefined}
                      style={{ height: ROW_HEIGHT, paddingLeft: graphWidth + 4 }}
                    >
                      <UnstyledButton
                        className={classes.jumpButton}
                        onClick={() => {
                          setPendingDelete(null)
                          jumpToHistoryNode(branchId, node.entry.id)
                        }}
                        aria-current={active ? 'step' : undefined}
                        aria-label={t('history.treeStep', { step: label, variant })}
                        title={[label, ...node.entry.changes.map((change) => formatHistoryChange(change, t))].join('\n')}
                      >
                        <Text component="span" size="sm" fw={active ? 600 : 400} truncate="end" className={classes.label}>
                          {label}
                        </Text>
                        <Group gap={4} wrap="nowrap" className={classes.details}>
                          {node.tips.map((id) => {
                            const tip = historyBranches.find((item) => item.id === id)!
                            return <Badge key={id} size="xs" variant="light" color={COLORS[(tip.number - 1) % COLORS.length]}>
                              {historyBranchLabel(tip, t)}
                            </Badge>
                          })}
                          {active && <Text component="span" size="xs">{t('history.active')}</Text>}
                          {future && <Text component="span" size="xs">{t('history.redoStep')}</Text>}
                        </Group>
                      </UnstyledButton>
                      <Tooltip label={t('history.createBranch')} withArrow>
                        <ActionIcon
                          className={classes.createButton} variant="subtle" color="blue" size="sm"
                          disabled={!canCreateHistoryBranch}
                          aria-label={t('history.createBranchAt', { step: label, variant })}
                          onClick={() => {
                            setPendingDelete(null)
                            createHistoryBranch(branchId, node.entry.id)
                          }}
                        ><GitBranchIcon size={15} /></ActionIcon>
                      </Tooltip>
                      {onActiveBranch && index > 0 && (
                        <Tooltip label={t('history.deleteEntry')} withArrow>
                          <ActionIcon
                            className={classes.deleteButton} variant="subtle" color="gray" size="sm"
                            aria-label={t('history.deleteEntry')}
                            onClick={() => requestDelete(node.entry.id)}
                          ><TrashIcon size={14} /></ActionIcon>
                        </Tooltip>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </Stack>
      )}
      {branchAction && image !== null && <HistoryBranchDialog
        key={`${branchAction.type}-${branchAction.id}`} action={branchAction} onClose={() => setBranchAction(null)} />}
      {mergeOpened && image !== null && <HistoryMergeDialog key={`${activeHistoryBranchId}-${activeHistoryId}-${historyBranches.map((branch) => branch.entries[branch.entries.length - 1].id).join(':')}`} onClose={() => setMergeOpened(false)} />}
      <ConfirmDialog
        opened={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete?.branchId === activeHistoryBranchId) deleteHistoryEntry(pendingDelete.id)
          setPendingDelete(null)
        }}
        title={t('history.deleteActiveTitle')}
        message={t('history.deleteActiveMessage')}
        confirmColor="red"
      />
    </Stack>
  )
}
