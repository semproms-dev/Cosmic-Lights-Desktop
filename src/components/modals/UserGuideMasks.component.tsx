import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import masksExample from '../../assets/user-guide/masks-panel-example.webp'
import masksUsageExample from '../../assets/user-guide/example-usage-masks.gif'
import masksContextMenuExample from '../../assets/user-guide/menu-context-masks.webp'

export function UserGuideMasksComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.masks.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.masks.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.masks.toolDetails')}
        </Text>
        <UserGuideImage
          src={masksExample}
          alt={t('userGuide.masks.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.masks.usageLabel')}
        </Text>
        <UserGuideImage
          src={masksUsageExample}
          alt={t('userGuide.masks.usageAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.masks.contextMenuLabel')}
        </Text>
        <UserGuideImage
          src={masksContextMenuExample}
          alt={t('userGuide.masks.contextMenuAlt')}
        />
      </Stack>
    </Stack>
  )
}
