import { useEffect, useMemo, useState } from 'react'
import { Alert, Button, Stack, Text, Textarea } from '@mantine/core'
import { invoke } from '@tauri-apps/api/core'
import { useTranslation } from 'react-i18next'

export function Mcp() {
  const { t } = useTranslation(['common'])
  const [serverPath, setServerPath] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    void invoke<string>('mcp_server_path')
      .then(setServerPath)
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason))
      })
  }, [])

  const config = useMemo(() => {
    if (serverPath === null) return ''
    return JSON.stringify({
      mcpServers: {
        'cosmic-lights': { command: serverPath, args: [] },
      },
    }, null, 2)
  }, [serverPath])

  async function copyConfig() {
    try {
      await navigator.clipboard.writeText(config)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }

  return (
    <Stack gap="md">
      <Text size="sm">{t('settings.mcpDescription')}</Text>
      {error !== null ? (
        <Alert color="yellow" title={t('settings.mcpUnavailable')}>
          {error}
        </Alert>
      ) : (
        <>
          <Text size="sm" c="dimmed">{t('settings.mcpInstructions')}</Text>
          <Textarea
            aria-label={t('settings.mcpConfig')}
            value={config || t('settings.mcpLoading')}
            readOnly
            minRows={6}
            autosize
            styles={{ input: { fontFamily: 'monospace' } }}
          />
          <Button onClick={() => void copyConfig()} disabled={serverPath === null}>
            {copied ? t('settings.mcpCopied') : t('settings.mcpCopy')}
          </Button>
        </>
      )}
    </Stack>
  )
}
