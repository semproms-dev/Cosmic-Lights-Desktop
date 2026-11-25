import { ComponentType, useEffect, useMemo, useRef, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { useDisclosure } from '@mantine/hooks'
import { createTheme, Loader, LoadingOverlay, MantineProvider, Modal, useMantineColorScheme } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { ContextMenuProvider } from 'mantine-contextmenu'
import '@mantine/core/styles.css'
import '@mantine/carousel/styles.css'
import 'mantine-contextmenu/styles.css'
import { LateralNavBar, type ToolKey } from './navigation/elements/LateralNavBar'
import { TopNavBar } from './navigation/elements/TopNavBar'
import { useFullscreen } from './navigation/elements/useFullscreen'
import { PhotoStrip } from './navigation/elements/PhotoStrip'
import { usePhotoLibrary } from './editor/usePhotoLibrary'
import { AdjustmentsPanel } from './navigation/panels/AdjustmentsPanel'
import { MasksPanel } from './navigation/panels/MaskPanel'
import { ShortcutsPanel } from './navigation/panels/ShortcutsPanel'
import { Presets } from './navigation/panels/Presets'
import { AboutModal } from './components/modals/About.modal'
import { WelcomeScreen } from './components/welcome/WelcomeScreen'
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
  const { t } = useTranslation(['common'])
  const { preferences } = usePreferences()
  const { image, imageStatus, masks, activeMaskId, maskOverlayHidden, loadImage } = useEditor()
  const photoLibrary = usePhotoLibrary()
  const { fullscreen, toggle: toggleFullscreen } = useFullscreen()
  const [activeTool, setActiveTool] = useState<string>('adjustments')
  // The welcome screen is a desktop-only first step; browser dev starts directly.
  const [showWelcome, setShowWelcome] = useState(() => isTauri())
  const [previewsLoading, setPreviewsLoading] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpened, { open: openSettings, close: closeSettings }] = useDisclosure(false)
  const [aboutOpened, { open: openAbout, close: closeAbout }] = useDisclosure(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const testImageLoaded = useRef(false)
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

  useEffect(() => {
    const testImage = (import.meta.env as Record<string, string | undefined>).VITE_TEST_IMAGE
    if (!testImage || testImageLoaded.current) return
    testImageLoaded.current = true
    void (async () => {
      const response = await fetch(testImage)
      const blob = await response.blob()
      await loadImage(new File([blob], testImage.split('/').pop() ?? 'test-image', { type: blob.type }))
    })()
  }, [loadImage])

  const handleToolChange = (key: ToolKey) => {
    if (key === 'info') {
      setInfoOpen((open) => !open)
      return
    }
    setActiveTool((current) => (current === key ? '' : key))
  }

  const handleContinue = async () => {
    await photoLibrary.resumeLastSession()
    setShowWelcome(false)
  }

  const handleNewDirectory = async () => {
    // A cancelled dialog leaves the library empty; the editor opens normally.
    await photoLibrary.runAction('choose-folder')
    setShowWelcome(false)
  }

  const theme = useMemo(
    () => createTheme({ primaryColor: preferences.theme, focusRing: preferences.focusRing }),
    [preferences.theme, preferences.focusRing],
  )

  return (
    <MantineProvider theme={theme} defaultColorScheme={preferences.appearance}>
      <ContextMenuProvider>
        <ColorSchemeSync appearance={preferences.appearance} />
        {showWelcome ? (
          <WelcomeScreen
            lastFolderPath={photoLibrary.lastFolderPath}
            lastPhotoPath={photoLibrary.lastPhotoPath}
            onContinue={() => void handleContinue()}
            onNewDirectory={() => void handleNewDirectory()}
          />
        ) : (
          <main className="app-shell">
            <TopNavBar
              onOpenImage={() => fileInputRef.current?.click()}
              onOpenSettings={openSettings}
              onOpenAbout={openAbout}
              fullScreen={fullscreen}
              onToggleFullScreen={toggleFullscreen}
              menuPosition={preferences.menuPosition}
              navBarPosition={preferences.navBarPosition}
              disabled={previewsLoading}
            />
            <OpenImageButton fileInputRef={fileInputRef} />
            <div className="editor-layout" inert={previewsLoading} aria-busy={previewsLoading}>
              <div
                className="editor-stage"
                aria-label={t('app.editorArea')}
                style={{ order: preferences.panelPosition === 'left' ? 1 : 0 }}
              >
                {/* A low-quality frame is already on screen: refine in place
                    instead of covering the editor with a blocking loader. */}
                <LoadingOverlay visible={imageStatus === 'loading' && image?.preview !== true} />
                {image?.preview === true && imageStatus === 'loading' && (
                  <div className="quality-badge" role="status">
                    <Loader size="xs" />
                    {t('folderNav.refining')}
                  </div>
                )}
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
                  aria-label={t('app.toolPanel', { tool: t(`nav.${activeTool}`) })}
                  style={{ order: preferences.panelPosition === 'left' ? 0 : 1 }}
                >
                  <ActivePanel />
                </aside>
              )}
              <LateralNavBar
                active={activeTool as ToolKey}
                onChange={handleToolChange}
                position={preferences.panelPosition}
                disabled={previewsLoading}
              />
            </div>
            <PhotoStrip library={photoLibrary} onLoadingChange={setPreviewsLoading} />
            <Modal
              opened={settingsOpened}
              onClose={closeSettings}
              title={t('topNav.settings')}
              centered
              size={620}
              radius="md"
              classNames={{ body: 'settings-modal-body' }}
            >
              <SettingsModal />
            </Modal>
            <Modal
              opened={aboutOpened}
              onClose={closeAbout}
              title={t('topNav.about')}
              centered
              size="lg"
            >
              <AboutModal />
            </Modal>
            <Modal
              opened={infoOpen}
              onClose={() => setInfoOpen(false)}
              title={t('info.title')}
              centered
              size={'lg'}
            >
              <InfoPanel />
            </Modal>
          </main>
        )}
      </ContextMenuProvider>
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
