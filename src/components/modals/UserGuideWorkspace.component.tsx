import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import photoStripExample from '../../assets/user-guide/photo-panel-example.webp'
import editedTooltipExample from '../../assets/user-guide/edited-tooltip-example.webp'
import contextMenuExample from '../../assets/user-guide/menu-contextual-strip.webp'

export function UserGuideWorkspaceComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.workspace.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.workspace.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.workspace.photoActions')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.workspace.photoStripLabel')}
        </Text>
        <UserGuideImage
          src={photoStripExample}
          alt={t('userGuide.workspace.photoStripAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.workspace.contextMenuLabel')}
        </Text>
        <UserGuideImage
          src={contextMenuExample}
          alt={t('userGuide.workspace.contextMenuAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.workspace.fileModificationTitle')}
        </Text>
        <Text className={classes.textcontent}>
          {t('userGuide.workspace.fileModification')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.workspace.canvasTitle')}
        </Text>
        <Text className={classes.textcontent}>
          {t('userGuide.workspace.canvasActions')}
        </Text>
        <UserGuideImage
          src={editedTooltipExample}
          alt={t('userGuide.workspace.editedTooltipAlt')}
        />
      </Stack>
    </Stack>
  )
}
