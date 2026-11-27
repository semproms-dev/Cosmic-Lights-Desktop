import type { MouseEvent } from 'react'
import { Anchor, Badge, Divider, Group, Image, SimpleGrid, Stack, Text, ThemeIcon, Title } from '@mantine/core'
import { IconBrandGithub, IconBrandLinkedin, IconHeart, IconMail } from '@tabler/icons-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useTranslation } from 'react-i18next'

import logoCosmicLights from '../../assets/CosmicLightsLogo.png'
import { logger } from '../../logger'
import packageJson from '../../../package.json'
import classes from './About.modal.module.css'

const SUPPORT_EMAIL = 'cosmiclights-support@proton.me'
const SOURCE_URL = 'https://github.com/semproms-dev/Cosmic-Lights'
const TRANSLATOR_URL = 'https://es.linkedin.com/in/cristina-serrano-baixauli';
const DEVELOPER_URL = 'https://github.com/semproms-dev'

export function AboutModal() {
  const { t } = useTranslation(['common'])

  const openExternal = (url: string) => {
    void openUrl(url).catch((error: unknown) => {
      logger.error('About: could not open link', error)
      window.open(url, '_blank', 'noopener,noreferrer')
    })
  }

  const handleClick = (url: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    openExternal(url)
  }

  return (
    <Stack gap="lg">
      <div className={classes.hero}>
        <div className={classes.logoHalo}>
          <Image
            src={logoCosmicLights}
            alt="Cosmic Lights"
            h={112}
            w={112}
            fit="contain"
            className={classes.logo}
          />
        </div>
        <Title order={2} className={classes.name}>CosmicLights</Title>
        <Text className={classes.tagline}>{t('about.tagline')}</Text>
        <Badge
          variant="light"
          color="blue"
          size="lg"
          radius="xl"
          className={classes.versionBadge}
        >
          v{packageJson.version}
        </Badge>
      </div>

      <SimpleGrid cols={2} spacing="sm">
        <Anchor
          className={classes.linkCard}
          href={SOURCE_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleClick(SOURCE_URL)}
        >
          <ThemeIcon variant="light" color="blue" size="lg" radius="md">
            <IconBrandGithub size="1.125rem" stroke={1.5} />
          </ThemeIcon>
          <span className={classes.linkText}>
            <Text component="span" size="sm" fw={600}>{t('about.sourceCode')}</Text>
            <Text component="span" size="xs" c="dimmed">GitHub</Text>
          </span>
        </Anchor>

        <Anchor
          className={classes.linkCard}
          href={`mailto:${SUPPORT_EMAIL}`}
          onClick={handleClick(`mailto:${SUPPORT_EMAIL}`)}
        >
          <ThemeIcon variant="light" color="grape" size="lg" radius="md">
            <IconMail size="1.125rem" stroke={1.5} />
          </ThemeIcon>
          <span className={classes.linkText}>
            <Text component="span" size="sm" fw={600}>{t('about.email')}</Text>
            <Text component="span" size="xs" c="dimmed" className={classes.linkValue}>{SUPPORT_EMAIL}</Text>
          </span>
        </Anchor>
      </SimpleGrid>
      <SimpleGrid cols={1} spacing="sm">
        <div className={classes.thanksCard}>
          <Group gap="xs" mb="xs">
            <ThemeIcon variant="light" size="md" radius="md">
              <IconHeart size="1rem" stroke={1.5} />
            </ThemeIcon>
            <Title order={4}>{t('about.thanksTitle')}</Title>
          </Group>

          <Text size="sm" c="dimmed" mb="sm">
            {t('about.thanksDescription')}
          </Text>

          <Stack gap="xs">
            <Anchor
              className={`${classes.linkCard} ${classes.thanksLink}`}
              href={DEVELOPER_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleClick(DEVELOPER_URL)}
            >
              <ThemeIcon variant="light" color="blue" size="lg" radius="md">
                <IconBrandGithub size="1.125rem" stroke={1.5} />
              </ThemeIcon>
              <span className={classes.linkText}>
                <Text component="span" size="sm" fw={600}>Luis Adelantado</Text>
                <Text component="span" size="xs" c="dimmed">Architechture & Development</Text>
              </span>
            </Anchor>

            <Anchor
              className={`${classes.linkCard} ${classes.thanksLink}`}
              href={TRANSLATOR_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleClick(TRANSLATOR_URL)}
            >
              <ThemeIcon variant="light" color="blue" size="lg" radius="md">
                <IconBrandLinkedin size="1.125rem" stroke={1.5} />
              </ThemeIcon>
              <span className={classes.linkText}>
                <Text component="span" size="sm" fw={600}>Cristina Serrano Baixauli</Text>
                <Text component="span" size="xs" c="dimmed">Original idea</Text>
                <Text component="span" size="xs" c="dimmed">Logo design</Text>
                <Text component="span" size="xs" c="dimmed">Translation and localisation</Text>
              </span>
            </Anchor>
          </Stack>
        </div>
      </SimpleGrid>

      <Divider />

      <div className={classes.footer}>
        <Text className={classes.footerText}>{t('about.builtWith')}</Text>
        <Text className={classes.footerText}>
          &copy; {new Date().getFullYear()} {t('about.copyright')}
        </Text>
      </div>
    </Stack>
  )
}
