import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import trashExample from '../../assets/user-guide/trash-panel-example.webp'
import trashUsageExample from '../../assets/user-guide/example-usage-trash.gif'

export function UserGuideTrashComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.trash.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.trash.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.trash.bulkDetails')}
        </Text>
        <UserGuideImage
          src={trashExample}
          alt={t('userGuide.trash.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.trash.usageLabel')}
        </Text>
        <UserGuideImage
          src={trashUsageExample}
          alt={t('userGuide.trash.usageAlt')}
        />
      </Stack>
    </Stack>
  )
}
