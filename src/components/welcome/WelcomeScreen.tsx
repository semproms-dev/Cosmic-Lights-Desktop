
import { CSSProperties, Loader, Text, Title, Tooltip } from '@mantine/core'
import { ArrowRightIcon, ClockCounterClockwiseIcon, FolderOpenIcon, GearIcon } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState, type MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import packageJson from '../../../package.json'
import logoCosmicLights from '../../assets/CosmicLightsLogo.png'
import welcome1 from '../../assets/welcome/welcome-1.jpg'
import welcome2 from '../../assets/welcome/welcome-2.jpg'
import welcome5 from '../../assets/welcome/welcome-5.jpg'
import welcome4 from '../../assets/welcome/welcome-4.jpg';
import welcome8 from '../../assets/welcome/welcome-8.jpeg';
import welcome12 from '../../assets/welcome/welcome-12.jpg';
import { logger } from '../../logger'
import classes from './WelcomeScreen.module.css'
import { usePreferences } from '../../preferences/PreferencesProvider'

interface Slide {
  /** Vite rewrites imported assets (including hashed filenames) to a URL that
   * also works with Tauri's custom protocol in the production bundle. */
  src: string
  title: string
  wikipedia: string
  theme: string
}


const SLIDES: Slide[] = [
  {
    src: welcome1,
    title: 'Pleiades open start cluster',
    wikipedia: 'https://en.wikipedia.org/wiki/Pleiades',
    theme: 'dark' // Valid also for gray theme
  },
  {
    src: welcome2,
    title: 'Swallow',
    wikipedia: 'https://en.wikipedia.org/wiki/Swallow',
    theme: 'dark'
  },
  {
    src: welcome5,
    title: 'Andromeda galaxy',
    wikipedia: 'https://en.wikipedia.org/wiki/Andromeda_Galaxy',
    theme: 'dark'
  },
  {
    src: welcome4,
    title: 'Windmills',
    wikipedia: 'https://en.wikipedia.org/wiki/Wind_power',
    theme: 'light'
  },
  {
    src: welcome12,
    title: 'V1 speed',
    wikipedia: 'https://en.wikipedia.org/wiki/V_speeds',
    theme: 'light'
  },
  {
    src: welcome8,
    title: 'Moon',
    wikipedia: 'https://en.wikipedia.org/wiki/Moon',
    theme: 'light'
  }
]

const SECONDS_PER_SLIDE = 5

type WelcomeAction = 'continue' | 'directory' | 'empty' | 'settings'

interface WelcomeScreenProps {
  lastFolderPath: string | null
  lastPhotoPath: string | null
  onContinue: () => void | Promise<void>
  onNewDirectory: () => void | Promise<void>
  onOpenSettings: () => void | Promise<void>
  onOpenEmpty: () => void | Promise<void>
}

/** File-name part of a path, without needing the async Tauri path helper. */
function fileLabel(path: string | null): string {
  return path?.split(/[\\/]/).filter(Boolean).pop() ?? ''
}

function openExternal(url: string) {
  void openUrl(url).catch((error: unknown) => {
    logger.error('Welcome: could not open link', error)
    window.open(url, '_blank', 'noopener,noreferrer')
  })
}

/** First screen: resume the persisted session or choose a fresh directory. */
export function WelcomeScreen({
  lastFolderPath,
  lastPhotoPath,
  onContinue,
  onNewDirectory,
  onOpenSettings,
  onOpenEmpty,
}: WelcomeScreenProps) {
  const { t } = useTranslation(['common'])
  const folder = fileLabel(lastFolderPath)
  const photo = fileLabel(lastPhotoPath)
  const [active, setActive] = useState(0)
  const [busyAction, setBusyAction] = useState<WelcomeAction | null>(null)
  const {preferences} = usePreferences();
  const slides = preferences.appearance === 'light' ? SLIDES.filter(element => element.theme === 'light') : SLIDES.filter(element => element.theme === 'dark');
  const activeSlide = slides[active] ?? slides[0]
  const totalDuration = SECONDS_PER_SLIDE * slides.length
  const slideKey = slides.map(slide => slide.src).join('|')

  useEffect(() => {
    const count = slides.length
    if (count === 0) return
    // The CSS carousel restarts when the slide set changes, so reset the index
    // too; otherwise the tooltip title and the visible image drift apart.
    setActive(0)
    const id = window.setInterval(
      () => setActive((index) => (index + 1) % count),
      SECONDS_PER_SLIDE * 1000
    )
    return () => window.clearInterval(id)
  }, [slideKey])

  const handleLinkClick = (url: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    openExternal(url)
  }

  const runAction = async (action: WelcomeAction, callback: () => void | Promise<void>) => {
    if (busyAction !== null) return
    setBusyAction(action)
    try {
      await callback()
    } catch (error) {
      logger.error(`Welcome: ${action} action failed`, error)
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className={classes.screen}>
      <Tooltip.Floating
        label={<span key={activeSlide.src}>{activeSlide.title}</span>}
        position="right"
        offset={16}
      >
        <div
          className={`${classes.visual} welcome-visual`}
          style={{ '--carousel-duration': `${totalDuration}s` } as CSSProperties}
        >
          {slides.map((slide, index) => (
            <a
              key={slide.src}
              className={`${classes.slide} welcome-slide`}
              href={slide.wikipedia}
              target="_blank"
              rel="noopener noreferrer"
              aria-hidden={index !== active}
              tabIndex={index === active ? 0 : -1}
              onClick={handleLinkClick(slide.wikipedia)}
              style={{
                backgroundImage: `url('${slide.src}')`,
                animationDelay: `${index * SECONDS_PER_SLIDE}s`,
                pointerEvents: index === active ? 'auto' : 'none',
              }}
            />
          ))}
        </div>
      </Tooltip.Floating>
      <div className={classes.content}>
        <div className={classes.glow} aria-hidden="true" />
        <Text size="sm" c="dimmed" className={classes.version}>v{packageJson.version}</Text>
        <img className={classes.logo} src={logoCosmicLights} alt="Cosmic Lights" />
        <Title order={1} className={classes.appName}>Cosmic Lights</Title>
        <Text c="dimmed" style={{fontWeight: 'bold'}}>{t('about.tagline')}</Text>

        <Title order={3} className={classes.question}>{t('welcome.title')}</Title>

        <div className={classes.options} style={{marginTop: '50px'}}>
          <button
            type="button"
            className={classes.option}
            disabled={lastFolderPath === null || busyAction !== null}
            aria-busy={busyAction === 'continue'}
            onClick={() => void runAction('continue', onContinue)}
          >
            <span className={classes.icon} aria-hidden="true">
              {busyAction === 'continue'
                ? <Loader size={24} />
                : <ClockCounterClockwiseIcon size={26} />}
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

          <button
            type="button"
            className={classes.option}
            disabled={busyAction !== null}
            aria-busy={busyAction === 'directory'}
            onClick={() => void runAction('directory', onNewDirectory)}
          >
            <span className={classes.icon} aria-hidden="true">
              {busyAction === 'directory'
                ? <Loader size={24} />
                : <FolderOpenIcon size={26} />}
            </span>
            <span className={classes.optionText}>
              <Text fw={600}>{t('welcome.newDirectory')}</Text>
              <Text size="sm" c="dimmed">{t('welcome.newDirectoryDesc')}</Text>
            </span>
          </button>

          <button
            type="button"
            className={classes.option}
            disabled={busyAction !== null}
            aria-busy={busyAction === 'empty'}
            onClick={() => void runAction('empty', onOpenEmpty)}
          >
            <span className={classes.icon} aria-hidden="true">
              {busyAction === 'empty'
                ? <Loader size={24} />
                : <ArrowRightIcon size={26} />}
            </span>
            <span className={classes.optionText}>
              <Text fw={600}>{t('welcome.openEmpty')}</Text>
              <Text size="sm" c="dimmed">{t('welcome.openEmptyDesc')}</Text>
            </span>
          </button>

          <button
            type="button"
            className={classes.option}
            disabled={busyAction !== null}
            aria-busy={busyAction === 'settings'}
            onClick={() => void runAction('settings', onOpenSettings)}
          >
            <span className={classes.icon} aria-hidden="true">
              {busyAction === 'settings'
                ? <Loader size={24} />
                : <GearIcon size={26} />}
            </span>
            <span className={classes.optionText}>
              <Text fw={600}>{t('topNav.settings')}</Text>
              <Text size="sm" c="dimmed">
                {t('settings.theme')} · {t('settings.language')} · {t('settings.font')}
              </Text>
            </span>
          </button>
        </div>
        <a href='https://www.instagram.com/semproms_/' target='_blank'><Text size="sm" c="dimmed" className={classes.credits}>Pictures by Luis Adelantado</Text></a>
        <a className={classes.astley} target='_blank' href='https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ&start_radio=1'><Text size='sm' c={'dimmed'}>Discovering nature with you since 2026</Text></a>
      </div>
    </div>
  )
}
