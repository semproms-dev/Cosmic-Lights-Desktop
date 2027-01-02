import { Button, Tabs, Text } from '@mantine/core'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { General } from './screen/General.screen.modal'
import { Language } from './screen/Language.screen.modal'
import { Mcp } from './screen/Mcp.screen.modal'
import { Accessibility } from './screen/Accessibility.screen.modal'
import classes from './Settings.modal.module.css'
import { usePreferences } from '../../preferences/PreferencesProvider'
import { modals } from '@mantine/modals'

export function SettingsModal({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation(['common'])
  const [activeTab, setActiveTab] = useState<string | null>('general')
  const { resetPreferences } = usePreferences();

  return (
    <Tabs value={activeTab} onChange={setActiveTab} keepMounted keepMountedMode="display-none" orientation="vertical" variant="pills" className={compact ? classes.compactTabs : classes.tabs}>
      <Tabs.List className={classes.list}>
        <Tabs.Tab value="general" className={classes.tab}>
          {compact ? t('settings.appearance') : t('settings.general')}
        </Tabs.Tab>
        {!compact && <Tabs.Tab value="mcp" className={classes.tab}>MCP</Tabs.Tab>}
        {compact && <Tabs.Tab value="language" className={classes.tab}>{t('settings.language')}</Tabs.Tab>}
        {!compact && <Tabs.Tab value="accessibility" className={classes.tab}>{t('settings.accessibility')}</Tabs.Tab>}
      </Tabs.List>
      <Tabs.Panel value="general" className={classes.panel} data-visible={activeTab === 'general'} aria-hidden={activeTab !== 'general'} inert={activeTab !== 'general'}>
        <General compact={compact} />
      </Tabs.Panel>
      {compact && (
        <Tabs.Panel value="language" className={classes.panel} data-visible={activeTab === 'language'} aria-hidden={activeTab !== 'language'} inert={activeTab !== 'language'}>
          <Language />
        </Tabs.Panel>
      )}
      {!compact && (
        <Tabs.Panel value="accessibility" className={classes.panel} data-visible={activeTab === 'accessibility'} aria-hidden={activeTab !== 'accessibility'} inert={activeTab !== 'accessibility'}>
          <Accessibility />
        </Tabs.Panel>
      )}
      {!compact && (
        <Tabs.Panel value="mcp" className={classes.panel} data-visible={activeTab === 'mcp'} aria-hidden={activeTab !== 'mcp'} inert={activeTab !== 'mcp'}>
          <Mcp />
        </Tabs.Panel>
      )}
      <Button color='gray' onClick={() => modals.openConfirmModal({
        title: t('settings.resetTitle'),
        children: <Text size="sm">{t('settings.resetMessage')}</Text>,
        labels: { confirm: t('confirm.confirm'), cancel: t('confirm.cancel') },
        onConfirm: () => {
          resetPreferences();
        }
      })}>{t('settings.resetButton')}</Button>
    </Tabs>

  )
}
