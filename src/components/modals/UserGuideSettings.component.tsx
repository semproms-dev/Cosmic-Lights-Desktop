import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import settingsExample from '../../assets/user-guide/settings-panel-general.webp'

export function UserGuideSettingsComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.settings.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.settings.description')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.settings.accessibilityTitle')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.settings.accessibility')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.settings.languageTitle')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.settings.language')}
        </Text>
        <UserGuideImage
          src={settingsExample}
          alt={t('userGuide.settings.panelAlt')}
        />
      </Stack>
    </Stack>
  )
}
