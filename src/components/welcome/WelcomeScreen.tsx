import { Text, Title } from '@mantine/core'
import { ClockCounterClockwiseIcon, FolderOpenIcon } from '@phosphor-icons/react'
import { useTranslation } from 'react-i18next'
import logoCosmicLights from '../../assets/CosmicLightsLogo.png'
import classes from './WelcomeScreen.module.css'

interface WelcomeScreenProps {
  lastFolderPath: string | null
  lastPhotoPath: string | null
  onContinue: () => void
  onNewDirectory: () => void
}

/** File-name part of a path, without needing the async Tauri path helper. */
function fileLabel(path: string | null): string {
  return path?.split(/[\\/]/).filter(Boolean).pop() ?? ''
}

/** First screen: resume the persisted session or choose a fresh directory. */
export function WelcomeScreen({
  lastFolderPath,
  lastPhotoPath,
  onContinue,
  onNewDirectory,
}: WelcomeScreenProps) {
  const { t } = useTranslation(['common'])
  const folder = fileLabel(lastFolderPath)
  const photo = fileLabel(lastPhotoPath)

  return (
    <div className={classes.screen}>
      <div className={classes.visual} aria-hidden="true" />
      <div className={classes.content}>
        <div className={classes.glow} aria-hidden="true" />
        <img className={classes.logo} src={logoCosmicLights} alt="Cosmic Lights" />
        <Title order={1} className={classes.appName}>Cosmic Lights</Title>
        <Text c="dimmed" style={{fontWeight: 'bold'}}>{t('about.tagline')}</Text>

        <Title order={3} className={classes.question}>{t('welcome.title')}</Title>
        <div className={classes.options}>
          <button
            type="button"
            className={classes.option}
            disabled={lastFolderPath === null}
            onClick={onContinue}
          >
            <span className={classes.icon} aria-hidden="true">
              <ClockCounterClockwiseIcon size={26} />
            </span>
            <span className={classes.optionText}>
              <Text fw={600}>{t('welcome.continue')}</Text>
              <Text size="sm" c="dimmed">
                {lastFolderPath === null
                  ? t('welcome.noPrevious')
                  : photo !== ''
                    ? t('welcome.continueDesc', { folder, photo })
                    : t('welcome.continueFolderOnly', { folder })}
              </Text>
            </span>
          </button>

          <button type="button" className={classes.option} onClick={onNewDirectory}>
            <span className={classes.icon} aria-hidden="true">
              <FolderOpenIcon size={26} />
            </span>
            <span className={classes.optionText}>
              <Text fw={600}>{t('welcome.newDirectory')}</Text>
              <Text size="sm" c="dimmed">{t('welcome.newDirectoryDesc')}</Text>
            </span>
          </button>
        </div>

        <Text size="xs" c="dimmed" className={classes.footer}>
          {t('welcome.footer')}
        </Text>
      </div>
    </div>
  )
}
