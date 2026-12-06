import { Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import exportExample from '../../assets/user-guide/export-panel-example.webp'

export function UserGuideExportComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.export.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.export.intro')}
        </Text>
        <Text size="md" className={classes.description}>
          {t('userGuide.export.formatDetails')}
        </Text>
        <UserGuideImage
          src={exportExample}
          alt={t('userGuide.export.panelAlt')}
        />
      </Stack>
    </Stack>
  )
}
