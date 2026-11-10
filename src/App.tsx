import { useEffect, useMemo, useState } from 'react'
import { useDisclosure } from '@mantine/hooks'
import { createTheme, MantineProvider, Modal, useMantineColorScheme } from '@mantine/core'
import '@mantine/core/styles.css'
import { LateralNavBar, type ToolKey } from './navigation/elements/LateralNavBar'
import { TopNavBar } from './navigation/elements/TopNavBar'
import { FolderNavBar } from './navigation/elements/FolderNavBar'
import { SettingsModal } from './components/modals/Settings.modal'
import { PreferencesProvider, usePreferences } from './preferences/PreferencesProvider'
import './App.css'

function ColorSchemeSync({ appearance }: { appearance: 'light' | 'dark' | 'auto' }) {
  const { setColorScheme } = useMantineColorScheme()

  useEffect(() => {
    setColorScheme(appearance)
  }, [appearance, setColorScheme])

  return null
}

function AppWindow() {
  const { preferences } = usePreferences()
  const [activeTool, setActiveTool] = useState<ToolKey>('adjustments')
  const [settingsOpened, { open: openSettings, close: closeSettings }] = useDisclosure(false)
  const theme = useMemo(
    () => createTheme({ primaryColor: preferences.theme, focusRing: preferences.focusRing }),
    [preferences.theme, preferences.focusRing],
  )

  return (
    <MantineProvider theme={theme} defaultColorScheme={preferences.appearance}>
      <ColorSchemeSync appearance={preferences.appearance} />
      <main className="app-shell">
        <TopNavBar
          onOpenSettings={openSettings}
          menuPosition={preferences.menuPosition}
          navBarPosition={preferences.navBarPosition}
        />
        <div className="editor-layout">
          <section className="editor-placeholder" aria-label="Área del editor" />
          <LateralNavBar
            active={activeTool}
            onChange={setActiveTool}
            position={preferences.panelPosition}
          />
        </div>
        <FolderNavBar />
        <Modal
          opened={settingsOpened}
          onClose={closeSettings}
          title="Ajustes"
          centered
          size={620}
          radius="md"
          classNames={{ body: 'settings-modal-body' }}
        >
          <SettingsModal />
        </Modal>
      </main>
    </MantineProvider>
  )
}

function App() {
  return (
    <PreferencesProvider>
      <AppWindow />
    </PreferencesProvider>
  )
}

export default App
