import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import welcomeExample from '../../assets/user-guide/welcome-example.webp'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'

export function UserGuideWelcomeComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.welcome.heading')}
        </Title>
        <Text size="md" className={classes.intro}>
          {t('userGuide.welcome.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.welcome.description')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.welcome.goals')}
        </Text>
        <UserGuideImage src={welcomeExample} alt={t('userGuide.welcome.imageAlt')} />
      </Stack>
    </Stack>
  )
}
