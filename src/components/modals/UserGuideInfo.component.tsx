import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import infoExample from '../../assets/user-guide/info-panel-example.webp'

export function UserGuideInfoComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.info.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.info.description')}
        </Text>
        <UserGuideImage src={infoExample} alt={t('userGuide.info.panelAlt')} />
      </Stack>
    </Stack>
  )
}
