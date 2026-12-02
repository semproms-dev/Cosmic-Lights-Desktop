import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import presetsExample from '../../assets/user-guide/presets-panel-example.webp'
import presetsUsageExample from '../../assets/user-guide/example-usage-presets.gif'

export function UserGuidePresetsComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.presets.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.presets.intro')}
        </Text>
        <UserGuideImage
          src={presetsExample}
          alt={t('userGuide.presets.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.presets.usageLabel')}
        </Text>
        <UserGuideImage
          src={presetsUsageExample}
          alt={t('userGuide.presets.usageAlt')}
        />
      </Stack>
    </Stack>
  )
}
