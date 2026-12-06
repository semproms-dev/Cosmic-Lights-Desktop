import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import explorerExample from '../../assets/user-guide/file-explorer-example.webp'
import explorerContextMenuExample from '../../assets/user-guide/contextual-menu-fileExplorer.webp'

export function UserGuideExplorerComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.fileExplorer.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.fileExplorer.intro')}
        </Text>
        <UserGuideImage
          src={explorerExample}
          alt={t('userGuide.fileExplorer.panelAlt')}
        />
        <Text size="md" className={classes.description}>
          {t('userGuide.fileExplorer.description')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.fileExplorer.navigationDetails')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.fileExplorer.contextMenuLabel')}
        </Text>
        <UserGuideImage
          src={explorerContextMenuExample}
          alt={t('userGuide.fileExplorer.contextMenuAlt')}
        />
      </Stack>
    </Stack>
  )
}
