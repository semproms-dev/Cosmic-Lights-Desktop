import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import cropExample from '../../assets/user-guide/crop-panel-example.webp'
import cropUsageExample from '../../assets/user-guide/example-usage-crop.gif'

export function UserGuideCropComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.crop.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.crop.intro')}
        </Text>
        <UserGuideImage
          src={cropExample}
          alt={t('userGuide.crop.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.crop.usageLabel')}
        </Text>
        <UserGuideImage
          src={cropUsageExample}
          alt={t('userGuide.crop.usageAlt')}
        />
      </Stack>
    </Stack>
  )
}
