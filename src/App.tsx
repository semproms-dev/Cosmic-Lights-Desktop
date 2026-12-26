import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { Combobox, createTheme, Loader, MantineProvider, Menu, Modal, Popover, useMantineColorScheme } from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { useReducedMotion } from '@mantine/hooks'
import { useTranslation } from 'react-i18next'
import { PreferencesProvider, usePreferences } from './preferences/PreferencesProvider'
import { WelcomeScreen } from './components/welcome/WelcomeScreen'
import { UserGuidePromptModal } from './components/modals/UserGuidePrompt.modal'
import type { StartupAction } from './EditorRuntime'
import { Notifications } from '@mantine/notifications';
import '@mantine/notifications/styles.css';
import '@mantine/core/styles.css'
import './App.css'

const EditorRuntime = lazy(async () => {
  const module = await import('./EditorRuntime')
  return { default: module.EditorRuntime }
})

const SettingsModal = lazy(async () => {
  const module = await import('./components/modals/Settings.modal')
  return { default: module.SettingsModal }
})

const LAST_FOLDER_KEY = 'cosmiclights.lastPhotoDirectory'
const LAST_PHOTO_KEY = 'cosmiclights.lastPhoto'

function storedPath(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function storedLastFolder(): string | null {
  const path = storedPath(LAST_FOLDER_KEY)
  if (path === null) return null
  const clean = path.trim().replace(/[\\/]+$/, '')
  if (clean === '' || clean === '/') return null
  if (clean.startsWith('/') && ['/proc', '/sys', '/dev', '/run'].some(
    (directory) => clean === directory || clean.startsWith(`${directory}/`),
  )) return null
  return path
}

function ColorSchemeSync({ appearance }: { appearance: 'light' | 'dark' | 'auto' }) {
  const { setColorScheme } = useMantineColorScheme()

  useEffect(() => {
    setColorScheme(appearance)
  }, [appearance, setColorScheme])

  return null
}

function AppShell() {
  const { t } = useTranslation(['common'])
  const { preferences } = usePreferences()
  const systemReduceMotion = useReducedMotion()
  const [startupAction, setStartupAction] = useState<StartupAction | null>(() =>
    isTauri() ? null : 'empty',
  )
  const [settingsOpened, setSettingsOpened] = useState(false)
  const theme = useMemo(
    () => {
      const reduceMotion = preferences.reduceMotion || systemReduceMotion
      const transitionProps = {
        transition: 'scale-y' as const,
        duration: reduceMotion ? 0 : 180,
        exitDuration: reduceMotion ? 0 : 140,
        timingFunction: 'ease-out',
      }
      return createTheme({
        primaryColor: preferences.theme,
        focusRing: preferences.focusRing,
        components: {
          Combobox: Combobox.extend({ defaultProps: { transitionProps } }),
          Menu: Menu.extend({ defaultProps: { transitionProps } }),
          Popover: Popover.extend({ defaultProps: { transitionProps } }),
        },
      })
    },
    [preferences.theme, preferences.focusRing, preferences.reduceMotion, systemReduceMotion],
  )
  const colorScheme = preferences.appearance === 'gray' ? 'dark' : preferences.appearance

  return (
    <MantineProvider theme={theme} defaultColorScheme={colorScheme}>
      <ModalsProvider>
      <Notifications
        autoClose={8000}
        containerWidth="min(560px, calc(100vw - 2rem))"
        styles={{
          notification: { minHeight: 82, padding: '1rem 1.25rem' },
        }}
      />
      <ColorSchemeSync appearance={colorScheme} />
      {startupAction === null ? (
        <WelcomeScreen
          lastFolderPath={storedLastFolder()}
          lastPhotoPath={storedPath(LAST_PHOTO_KEY)}
          onContinue={() => setStartupAction('continue')}
          onNewDirectory={() => setStartupAction('directory')}
          onOpenSettings={() => setSettingsOpened(true)}
          onOpenEmpty={() => setStartupAction('empty')}
        />
      ) : (
        <Suspense
          fallback={
            <main role="status" aria-live="polite" style={{ minHeight: '100vh', display: 'grid', placeItems: 'center' }}>
              <Loader />
            </main>
          }
        >
          <EditorRuntime startupAction={startupAction} />
        </Suspense>
      )}
      <Modal
        opened={settingsOpened}
        onClose={() => setSettingsOpened(false)}
        title={t('topNav.settings')}
        centered
        size={620}
        radius="md"
        classNames={{ body: 'settings-modal-body' }}
      >
        <Suspense fallback={<Loader /> }>
          <SettingsModal compact />
        </Suspense>
      </Modal>
      <UserGuidePromptModal />
      </ModalsProvider>
    </MantineProvider>
  )
}

function App() {
  return (
    <PreferencesProvider>
      <AppShell />
    </PreferencesProvider>
  )
}

export default App
