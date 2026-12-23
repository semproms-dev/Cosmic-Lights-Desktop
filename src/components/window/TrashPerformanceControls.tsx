import { useState, useSyncExternalStore } from 'react'
import { Button, Collapse, Group, Stack, Table, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import {
  clearTrashBenchmarks, getTrashBenchmarks, subscribeTrashBenchmarks, trashBenchmarksCsv,
} from '../../editor/trashBenchmarks'

export function TrashPerformanceControls() {
  const { t, i18n } = useTranslation(['common'])
  const runs = useSyncExternalStore(subscribeTrashBenchmarks, getTrashBenchmarks)
  const [expanded] = useState(false)
  const seconds = (ms: number) => (ms / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 3 })
  const download = () => {
    const url = URL.createObjectURL(new Blob([trashBenchmarksCsv()], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'cosmiclights-trash-benchmarks.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <Stack gap="xs" mt="sm">
      <Button
        size="compact-xs"
        variant="subtle"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
      >
        {t('trash.performance.measurements', { count: runs.length })}
      </Button>
      <Collapse expanded={expanded}>
        <Stack gap="xs">
          <Text size="xs" c="dimmed">{t('trash.performance.note')}</Text>
          {runs.length === 0 ? <Text size="xs">{t('trash.performance.empty')}</Text> : (
            <>
              <Table.ScrollContainer minWidth={850} style={{ maxHeight: 230, overflowY: 'auto' }}>
                <Table fz="xs" striped>
                  <Table.Thead><Table.Tr>
                    {['operation', 'workers', 'items', 'total', 'rename', 'renamed', 'copy', 'sync', 'mb', 'errors'].map((key) => (
                      <Table.Th key={key}>{t(`trash.performance.${key}`)}</Table.Th>
                    ))}
                  </Table.Tr></Table.Thead>
                  <Table.Tbody>{[...runs].reverse().map((run) => (
                    <Table.Tr key={run.id}>
                      <Table.Td>{t(`trash.performance.${run.operation}`)}</Table.Td>
                      <Table.Td>{run.metrics.workersRequested}/{run.metrics.workersUsed}</Table.Td>
                      <Table.Td>{run.metrics.totalItems}</Table.Td>
                      <Table.Td>{seconds(run.metrics.elapsedMs)}</Table.Td>
                      <Table.Td>{seconds(run.metrics.renameMs)}</Table.Td>
                      <Table.Td>{run.metrics.renamedFiles}</Table.Td>
                      <Table.Td>{seconds(run.metrics.copyMs)}</Table.Td>
                      <Table.Td>{seconds(run.metrics.syncMs)}</Table.Td>
                      <Table.Td>{(run.metrics.copiedBytes / 1_000_000).toLocaleString(i18n.language, { maximumFractionDigits: 1 })}</Table.Td>
                      <Table.Td>{run.metrics.failed + run.metrics.needsRecovery}</Table.Td>
                    </Table.Tr>
                  ))}</Table.Tbody>
                </Table>
              </Table.ScrollContainer>
              <Group gap="xs">
                <Button size="compact-xs" variant="default" onClick={download}>{t('trash.performance.export')}</Button>
                <Button size="compact-xs" variant="subtle" onClick={clearTrashBenchmarks}>{t('trash.performance.clear')}</Button>
              </Group>
            </>
          )}
        </Stack>
      </Collapse>
    </Stack>
  )
}
