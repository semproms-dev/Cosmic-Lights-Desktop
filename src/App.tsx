import { ComponentType, useEffect, useMemo, useRef, useState } from 'react'
import { useDisclosure } from '@mantine/hooks'
import { createTheme, LoadingOverlay, MantineProvider, Modal, useMantineColorScheme } from '@mantine/core'
import '@mantine/core/styles.css'
import { LateralNavBar, type ToolKey } from './navigation/elements/LateralNavBar'
import { TopNavBar } from './navigation/elements/TopNavBar'
import { FolderNavBar } from './navigation/elements/FolderNavBar'
import { AdjustmentsPanel } from './navigation/panels/AdjustmentsPanel'
import { MasksPanel } from './navigation/panels/MaskPanel'
import { ShortcutsPanel } from './navigation/panels/ShortcutsPanel'
import { Presets } from './navigation/panels/Presets'
import { SettingsModal } from './components/modals/Settings.modal'
import { PreferencesProvider, usePreferences } from './preferences/PreferencesProvider'
import './App.css'
import { InfoPanel } from './navigation/panels/InfoPanel'
import { ExportPanel } from './navigation/panels/ExportPanel'
import { CropPanel } from './navigation/panels/CropPanel'
import { EditorProvider } from './editor/EditorProvider'
import { useEditor } from './editor/editorContext'
import { Canvas } from './components/canvas/Canvas'
import { OpenImageButton } from './components/canvas/OpenImageButton'
import { CropOverlay } from './editor/CropOverlay'
import { GradientOverlay } from './editor/GradientOverlay'
import { RadialOverlay } from './editor/RadialOverlay'
import { ObjectPromptOverlay } from './editor/ObjectPromptOverlay'

function ColorSchemeSync({ appearance }: { appearance: 'light' | 'dark' | 'auto' }) {
  const { setColorScheme } = useMantineColorScheme()

  useEffect(() => {
    setColorScheme(appearance)
  }, [appearance, setColorScheme])

  return null
}

const PANELS: Record<string, ComponentType> = {
  adjustments: AdjustmentsPanel,
  masks: MasksPanel,
  crop: CropPanel,
  shortcuts: ShortcutsPanel,
  presets: Presets,
  export: ExportPanel,
}

function AppWindow() {
  const { preferences } = usePreferences()
  const { imageStatus, masks, activeMaskId, maskOverlayHidden } = useEditor()
  const [activeTool, setActiveTool] = useState<string>('adjustments')
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpened, { open: openSettings, close: closeSettings }] = useDisclosure(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const ActivePanel = PANELS[activeTool];

  const activeMask = masks.find((mask) => mask.id === activeMaskId) ?? null
  const brushMaskId =
    activeTool === 'masks' && activeMask?.type === 'brush' ? activeMask.id : null
  const gradientMaskId =
    activeTool === 'masks' && activeMask?.type === 'linear' ? activeMask.id : null
  const radialMaskId =
    activeTool === 'masks' && activeMask?.type === 'radial' ? activeMask.id : null
  const overlayMaskId =
    activeTool === 'masks' && !maskOverlayHidden ? activeMaskId : null
  const objectMaskId =
    activeTool === 'masks' && activeMask?.type === 'object' ? activeMask.id : null

  const handleToolChange = (key: ToolKey) => {
    if (key === 'info') {
      setInfoOpen((open) => !open)
      return
    }
    setActiveTool((current) => (current === key ? '' : key))
  }

  const theme = useMemo(
    () => createTheme({ primaryColor: preferences.theme, focusRing: preferences.focusRing }),
    [preferences.theme, preferences.focusRing],
  )

  return (
    <MantineProvider theme={theme} defaultColorScheme={preferences.appearance}>
      <ColorSchemeSync appearance={preferences.appearance} />
      <main className="app-shell">
        <TopNavBar
          onOpenImage={() => fileInputRef.current?.click()}
          onOpenSettings={openSettings}
          menuPosition={preferences.menuPosition}
          navBarPosition={preferences.navBarPosition}
        />
        <OpenImageButton fileInputRef={fileInputRef} />
        <div className="editor-layout">
          <div
            className="editor-stage"
            aria-label="Área del editor"
            style={{ order: preferences.panelPosition === 'left' ? 1 : 0 }}
          >
            <LoadingOverlay visible={imageStatus === 'loading'} />
            <Canvas
              cropping={activeTool === 'crop'}
              brushMaskId={brushMaskId}
              gradientMaskId={gradientMaskId}
              radialMaskId={radialMaskId}
              overlayMaskId={overlayMaskId}
              objectMaskId={objectMaskId}
            />
            {activeTool === 'crop' && <CropOverlay onDone={() => setActiveTool('')} />}
            {gradientMaskId !== null && <GradientOverlay maskId={gradientMaskId} />}
            {radialMaskId !== null && <RadialOverlay maskId={radialMaskId} />}
            {objectMaskId !== null && <ObjectPromptOverlay maskId={objectMaskId} />}
          </div>
          {ActivePanel && (
            <aside
              className="adjustments-panel-shell"
              aria-label={`${activeTool} panel`}
              style={{ order: preferences.panelPosition === 'left' ? 0 : 1 }}
            >
              <ActivePanel />
            </aside>
          )}
          <LateralNavBar
            active={activeTool as ToolKey}
            onChange={handleToolChange}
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
        <Modal
          opened={infoOpen}
          onClose={() => setInfoOpen(false)}
          title={'title'}
          centered
          size={'lg'}
        >
          <InfoPanel />
        </Modal>
      </main>
    </MantineProvider>
  )
}

function App() {
  return (
    <PreferencesProvider>
      <EditorProvider>
        <AppWindow />
      </EditorProvider>
    </PreferencesProvider>
  )
}

export default App
