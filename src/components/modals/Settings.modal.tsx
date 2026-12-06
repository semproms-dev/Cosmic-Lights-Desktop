import { Tabs } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { General } from './screen/General.screen.modal'
import { Language } from './screen/Language.screen.modal'
import { Accessibility } from './screen/Accessibility.screen.modal'
import classes from './Settings.modal.module.css'

export function SettingsModal({ compact = false }: { compact?: boolean }) {
  const { t } = useTranslation(['common'])

  return (
    <Tabs defaultValue="general" orientation="vertical" variant="pills" className={compact ? classes.compactTabs : classes.tabs}>
      <Tabs.List className={classes.list}>
        <Tabs.Tab value="general" className={classes.tab}>
          {compact ? t('settings.appearance') : t('settings.general')}
        </Tabs.Tab>
        {compact && <Tabs.Tab value="language" className={classes.tab}>{t('settings.language')}</Tabs.Tab>}
        {!compact && <Tabs.Tab value="accessibility" className={classes.tab}>{t('settings.accessibility')}</Tabs.Tab>}
      </Tabs.List>
      <Tabs.Panel value="general" className={classes.panel}>
        <General compact={compact} />
      </Tabs.Panel>

      {compact && (
        <Tabs.Panel value="language" className={classes.panel}>
          <Language />
        </Tabs.Panel>
      )}
      {!compact && (
        <Tabs.Panel value="accessibility" className={classes.panel}>
          <Accessibility />
        </Tabs.Panel>
      )}
    </Tabs>
  )
}
