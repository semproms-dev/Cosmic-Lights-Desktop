import { SimpleGrid, Stack, Text, Title } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideWelcome.component.module.css'
import { UserGuideImage } from './UserGuideImage.component'
import adjustmentsExample from '../../assets/user-guide/adjustments-panel-example.webp'
import basicsUsageExample from '../../assets/user-guide/example-usage-basics.gif'
import compareUsageExample from '../../assets/user-guide/example-usage-compare.gif'
import basicExample from '../../assets/user-guide/basic-panel-adjustments.webp'
import colorExample from '../../assets/user-guide/color-panel-adjustments.webp'
import detailsExample from '../../assets/user-guide/details-panel-adjustments.webp'
import effectsExample from '../../assets/user-guide/effects-panel-adjustments.webp'
import curvesExample from '../../assets/user-guide/curves-panel-adjustments.webp'

const ADJUSTMENT_SECTIONS = [
  { key: 'basic', image: basicExample },
  { key: 'color', image: colorExample },
  { key: 'details', image: detailsExample },
  { key: 'effects', image: effectsExample },
  { key: 'curves', image: curvesExample },
] as const

export function UserGuideAdjustmentsComponent() {
  const { t } = useTranslation(['common'])

  return (
    <Stack gap="md" className={classes.content}>
      <Stack gap={4}>
        <Title order={2} className={classes.title}>
          {t('userGuide.adjustments.title')}
        </Title>
        <Text size="md" className={classes.description}>
          {t('userGuide.adjustments.intro')}
        </Text>
        <UserGuideImage
          src={adjustmentsExample}
          alt={t('userGuide.adjustments.panelAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.adjustments.usageLabel')}
        </Text>
        <UserGuideImage
          src={basicsUsageExample}
          alt={t('userGuide.adjustments.usageAlt')}
        />
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.adjustments.denoiseTitle')}
        </Text>
        <Text size="sm" className={classes.description}>
          {t('userGuide.adjustments.denoiseDescription')}
        </Text>
        <Text size="sm" fw={600} className={classes.subtitle}>
          {t('userGuide.adjustments.compareTitle')}
        </Text>
        <Text size="sm" className={classes.description}>
          {t('userGuide.adjustments.compareDescription')}
        </Text>
        <UserGuideImage
          src={compareUsageExample}
          alt={t('userGuide.adjustments.compareAlt')}
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="md">
          {ADJUSTMENT_SECTIONS.map(({ key, image }) => (
            <Stack key={key} gap={4}>
              <Text size="sm" fw={600} className={classes.subtitle}>
                {t(`userGuide.adjustments.sections.${key}.name`)}
              </Text>
              <Text size="sm" className={classes.description}>
                {t(`userGuide.adjustments.sections.${key}.description`)}
              </Text>
              <UserGuideImage
                src={image}
                alt={t(`userGuide.adjustments.sections.${key}.alt`)}
              />
            </Stack>
          ))}
        </SimpleGrid>
        <Text size="md" className={classes.description}>
          {t('userGuide.adjustments.footer')}
        </Text>
      </Stack>
    </Stack>
  )
}
