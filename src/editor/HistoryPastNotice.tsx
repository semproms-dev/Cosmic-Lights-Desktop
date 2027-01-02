import { Alert, Button, Group, Text } from '@mantine/core'
import { GitBranchIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'
import { useEditorStatus } from './editorContext'
import { usePreferences } from '../preferences/PreferencesProvider'

/** Keep the consequence of editing the past visible even when History is closed. */
export function HistoryPastNotice() {
  const { t } = useTranslation(['common'])
  const { preferences, setShowWarningMessage } = usePreferences();
  const { image, canRedo, imageStatus, isDenoising, returnToHistoryTip } = useEditorStatus()
  if (!image || !canRedo) return null

  return preferences.showWarningMessage && 
    <Alert color="yellow" title={t('history.pastStepTitle')} icon={<GitBranchIcon size={18} />}
      role="status" aria-live="polite" mx="xs" my={4} style={{ flexShrink: 0 }}>
      <Group justify="space-between" align="flex-start" gap="xs">
        <Text size="sm" style={{ flex: '1 1 200px' }}>{t('history.pastStepWarning')}</Text>
        <Button size="xs" variant="light" color="yellow" onClick={returnToHistoryTip}
          disabled={isDenoising || imageStatus !== 'idle' || image.preview}>
          {t('history.returnToTip')}
        </Button>
        <Button size='xs' variant='light' color='yellow' onClick={() => {setShowWarningMessage(!preferences.showWarningMessage)}}>
          {t('history.notShowAgain')}
        </Button> 
      </Group>
    </Alert>
}
