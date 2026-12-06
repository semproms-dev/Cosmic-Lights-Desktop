import { Modal, Tabs } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuide.modal.module.css'
import { UserGuideAdjustmentsComponent } from './UserGuideAdjustments.component'
import { UserGuideCropComponent } from './UserGuideCrop.component'
import { UserGuideExplorerComponent } from './UserGuideExplorer.component'
import { UserGuideExportComponent } from './UserGuideExport.component'
import { UserGuideHistoryComponent } from './UserGuideHistory.component'
import { UserGuideInfoComponent } from './UserGuideInfo.component'
import { UserGuideMasksComponent } from './UserGuideMasks.component'
import { UserGuidePresetsComponent } from './UserGuidePresets.component'
import { UserGuideSettingsComponent } from './UserGuideSettings.component'
import { UserGuideShortcutsComponent } from './UserGuideShortcuts.component'
import { UserGuideTrashComponent } from './UserGuideTrash.component'
import { UserGuideWelcomeComponent } from './UserGuideWelcome.component'
import { UserGuideWorkspaceComponent } from './UserGuideWorkspace.component'

const SECTIONS = [
  { id: 'welcome', Content: UserGuideWelcomeComponent },
  { id: 'explorer', Content: UserGuideExplorerComponent },
  { id: 'workspace', Content: UserGuideWorkspaceComponent },
  { id: 'settings', Content: UserGuideSettingsComponent },
  { id: 'info', Content: UserGuideInfoComponent },
  { id: 'adjustments', Content: UserGuideAdjustmentsComponent },
  { id: 'masks', Content: UserGuideMasksComponent },
  { id: 'crop', Content: UserGuideCropComponent },
  { id: 'shortcuts', Content: UserGuideShortcutsComponent },
  { id: 'presets', Content: UserGuidePresetsComponent },
  { id: 'history', Content: UserGuideHistoryComponent },
  { id: 'trash', Content: UserGuideTrashComponent },
  { id: 'export', Content: UserGuideExportComponent },
] as const

export type UserGuideSection = (typeof SECTIONS)[number]['id']

export function UserGuideModal({
  opened,
  onClose,
}: {
  opened: boolean
  onClose: () => void
}) {
  const { t } = useTranslation(['common'])

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('userGuide.title')}
      centered
      size={900}
      radius="md"
    >
      <Tabs defaultValue="welcome" orientation="vertical" variant="pills" className={classes.tabs}>
        <Tabs.List className={classes.list} aria-label={t('userGuide.title')}>
          {SECTIONS.map(({ id }) => (
            <Tabs.Tab key={id} value={id} className={classes.tab}>
              {t(`userGuide.sections.${id}`)}
            </Tabs.Tab>
          ))}
        </Tabs.List>
        {SECTIONS.map(({ id, Content }) => (
          <Tabs.Panel key={id} value={id} className={classes.panel}>
            <Content />
          </Tabs.Panel>
        ))}
      </Tabs>
    </Modal>
  )
}
