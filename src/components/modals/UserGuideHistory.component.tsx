import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import historyExample from '../../assets/user-guide/change-log-example.webp'
import historyUsageExample from '../../assets/user-guide/example-usage-history.gif'

export function UserGuideHistoryComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.history.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.history.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.history.entryDetails')}
        </Text>
        <UserGuideImage
          src={historyExample}
          alt={t('userGuide.history.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.history.usageLabel')}
        </Text>
        <UserGuideImage
          src={historyUsageExample}
          alt={t('userGuide.history.usageAlt')}
        />
      </Stack>
    </Stack>
  )
}
