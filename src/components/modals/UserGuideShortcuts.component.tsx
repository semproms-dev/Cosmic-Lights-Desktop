import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import shortcutsExample from '../../assets/user-guide/shortcuts-pane-example.webp'

export function UserGuideShortcutsComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.shortcuts.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.shortcuts.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.shortcuts.usageDetails')}
        </Text>
        <UserGuideImage
          src={shortcutsExample}
          alt={t('userGuide.shortcuts.panelAlt')}
        />
      </Stack>
    </Stack>
  )
}
