import { Progress, Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import type { TrashProgress } from '../../editor/trash'

export function TrashOperationProgress({ progress }: { progress: TrashProgress }) {
  const { t } = useTranslation(['common'])
  const { completed, total, failed } = progress
  return (
    <Stack gap="xs" mt="sm" role="status" aria-live="polite">
      <Text size="sm">{t('trash.operationProgress', { completed, total, failed })}</Text>
      <Progress value={total > 0 ? completed / total * 100 : 0} aria-label={t('trash.operationProgress', { completed, total, failed })} />
    </Stack>
  )
}
