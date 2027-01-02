import { ComponentType, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { DeferredContent } from './components/DeferredContent'
import { isTauri } from '@tauri-apps/api/core'
import { useDisclosure, useHotkeys } from '@mantine/hooks'
import { Loader, LoadingOverlay, Modal, Notification, useMantineColorScheme } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { ContextMenuProvider } from './components/AnimatedContextMenuProvider'
import '@mantine/core/styles.css'
import '@mantine/carousel/styles.css'
import 'mantine-contextmenu/styles.css'
import { LateralNavBar, type DockToolKey, type PanelToolKey, type ToolKey } from './navigation/elements/LateralNavBar'
import { TopNavBar } from './navigation/elements/TopNavBar'
import { useFullscreen } from './navigation/elements/useFullscreen'
import { PhotoStrip } from './navigation/elements/PhotoStrip'
import { FileExplorer } from './navigation/elements/FileExplorer'
import { PathBar } from './navigation/elements/PathBar'
import { useFileExplorer } from './editor/useFileExplorer'
import { usePhotoLibrary } from './editor/usePhotoLibrary'
import { useUserPresets } from './editor/userPresets'
import { McpBridge } from './mcp/McpBridge'
import { PhotoActionsProvider } from './editor/photoActions'
import { WelcomeScreen } from './components/welcome/WelcomeScreen'
import { usePreferences } from './preferences/PreferencesProvider'
import './App.css'
import { EditorProvider } from './editor/EditorProvider'
import { HistoryPastNotice } from './editor/HistoryPastNotice'
import { useEditorStatus } from './editor/editorContext'
import { stepBrushSize } from './editor/masks'
import { Canvas } from './components/canvas/Canvas'
import { OpenImageButton } from './components/canvas/OpenImageButton'
import { HorizonOverlay } from './navigation/panels/HorizontalAlignComponent'
import { CropOverlay } from './editor/CropOverlay'
import { GradientOverlay } from './editor/GradientOverlay'
import { RadialOverlay } from './editor/RadialOverlay'
import { ObjectPromptOverlay } from './editor/ObjectPromptOverlay'
import type { TrashBulkRequest } from './navigation/panels/TrashPanel'
import { notifyPhotosRestored, restoreTrashBatch, trashErrorMessage, type TrashProgress, type TrashEntry } from './editor/trash'
import { logger } from './logger'
import { TrashOperationProgress } from './components/window/TrashOperationProgress'

function ColorSchemeSync({ appearance }: { appearance: 'light' | 'dark' | 'auto' }) {
  const { setColorScheme } = useMantineColorScheme()

  useEffect(() => {
    setColorScheme(appearance)
  }, [appearance, setColorScheme])

  return null
}

type PanelProps = {
  valuePanel?: string[]
  onValuePanelChange?: (value: string[]) => void
}

const PANELS: Record<PanelToolKey, ComponentType<PanelProps>> = {
  adjustments: lazy(() => import('./navigation/panels/AdjustmentsPanel').then(module => ({ default: module.AdjustmentsPanel }))),
  masks: lazy(() => import('./navigation/panels/MaskPanel').then(module => ({ default: module.MasksPanel }))),
  crop: lazy(() => import('./navigation/panels/CropPanel').then(module => ({ default: module.CropPanel }))),
  shortcuts: lazy(() => import('./navigation/panels/ShortcutsPanel').then(module => ({ default: module.ShortcutsPanel }))),
  presets: lazy(() => import('./navigation/panels/Presets').then(module => ({ default: module.Presets }))),
  export: lazy(() => import('./navigation/panels/ExportPanel').then(module => ({ default: module.ExportPanel }))),
}

const HistoryPanel = lazy(() => import('./navigation/panels/HistoryPanel').then(module => ({ default: module.HistoryPanel })))
const InfoPanel = lazy(() => import('./navigation/panels/InfoPanel').then(module => ({ default: module.InfoPanel })))
const AboutModal = lazy(() => import('./components/modals/About.modal').then(module => ({ default: module.AboutModal })))
const UserGuideModal = lazy(() => import('./components/modals/UserGuide.modal').then(module => ({ default: module.UserGuideModal })))
const SettingsModal = lazy(() => import('./components/modals/Settings.modal').then(module => ({ default: module.SettingsModal })))
const TrashPanel = lazy(() => import('./navigation/panels/TrashPanel').then(module => ({ default: module.TrashPanel })))
const ImportModalPictures = lazy(() => import('./components/modals/ImportModalPictures').then(module => ({ default: module.ImportModalPictures })))

export type StartupAction = 'continue' | 'directory' | 'empty'

function EditorWindow({ startupAction }: { startupAction: StartupAction }) {
  const { t } = useTranslation(['common'])
  const { preferences } = usePreferences()
  const {
    image,
    imageStatus,
    isDenoising,
    canUndo,
    canRedo,
    canResetImage,
    masks,
    activeMaskId,
    maskOverlayHidden,
    refiningMaskId,
    brush,
    setBrush,
    cropPreview,
    loadImage,
    showWelcome,
    closeWelcome,
    refreshTrashCount,
    userGuideOpened,
    closeUserGuide,
    openResetDialog,
    undo,
    redo,
    importPicturesOpened,
    closeImportPictures
  } = useEditorStatus()
  const photoLibrary = usePhotoLibrary()
  const userPresets = useUserPresets()
  const [explorerReady, setExplorerReady] = useState(startupAction === 'empty')
  const explorer = useFileExplorer(explorerReady)
  const mantineColorScheme = preferences.appearance === 'gray' ? 'dark' : preferences.appearance
  const { fullscreen, toggle: toggleFullscreen } = useFullscreen()
  const [activeTool, setActiveTool] = useState<PanelToolKey | null>('adjustments')
  const [adjustmentPanels, setAdjustmentPanels] = useState<string[]>(['basic'])
  // One shared dock prevents Explorer and History from competing for space,
  // while keeping the active editing tool open and its state intact.
  const [dockedPanel, setDockedPanel] = useState<DockToolKey | null>(() => isTauri() ? 'explorer' : null)
  const [dockClosing, setDockClosing] = useState(false)
  const [panelClosing, setPanelClosing] = useState(false)
  const [previewsLoading, setPreviewsLoading] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false);
  const [trashOpened, { open: openTrash, close: closeTrash }] = useDisclosure(false)
  const [trashBulkRequest, setTrashBulkRequest] = useState<TrashBulkRequest | null>(null)
  const [trashRestoreBusy, setTrashRestoreBusy] = useState(false)
  const [trashRestoreProgress, setTrashRestoreProgress] = useState<TrashProgress | null>(null)
  const [trashRestoreNotice, setTrashRestoreNotice] = useState<{ color: 'green' | 'red'; message: string } | null>(null)
  const [settingsOpened, { open: openSettings, close: closeSettings }] = useDisclosure(false)
  const [aboutOpened, { open: openAbout, close: closeAbout }] = useDisclosure(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const testImageLoaded = useRef(false)
  const startupActionHandled = useRef<StartupAction | null>(null)
  const ActivePanel = activeTool === null ? null : PANELS[activeTool];
  const dockOnLeft = preferences.explorerPosition === 'left'
  const panelOnLeft = preferences.panelPosition === 'left';
  const dockVisible = dockedPanel !== null
  const stageOrder = dockVisible && dockOnLeft ? 1 : (preferences.panelPosition === 'left' ? 1 : 0)
  const toolsOrder = preferences.panelPosition === 'left' ? 0 : (dockVisible ? 2 : 1)
  // Toggling either dock panel must not move the navigation bar.
  const navSide = preferences.lateralMenuPosition

  const toggleAdjustmentPanel = (panel: string) => {
    setActiveTool('adjustments')
    setAdjustmentPanels((current) => current.includes(panel)
      ? current.filter((value) => value !== panel)
      : [panel])
  }

  useHotkeys([
    ['mod+O', () => { if (!previewsLoading && !isDenoising) fileInputRef.current?.click() }],
    ['mod+shift+R', () => { if (canResetImage && !isDenoising) openResetDialog() }],
    ['mod+Z', () => { if (canUndo && !isDenoising) undo() }],
    ['mod+shift+Z', () => { if (canRedo && !isDenoising) redo() }],
    ['?', () => setActiveTool('shortcuts')],
    ['mod+-', () => { if (activeTool === 'masks') setBrush({ size: stepBrushSize(brush.size, -1) }) }],
    ['mod++', () => { if (activeTool === 'masks') setBrush({ size: stepBrushSize(brush.size, 1) }) }],
    ['Alt+Shift+F1', () => toggleAdjustmentPanel('basic')],
    ['Alt+Shift+F2', () => toggleAdjustmentPanel('color')],
    ['Alt+Shift+F3', () => toggleAdjustmentPanel('details')],
    ['Alt+Shift+F4', () => toggleAdjustmentPanel('effects')],
    ['Alt+Shift+F5', () => toggleAdjustmentPanel('curves')],
    ['Alt+Shift+F6', () => handleToolChange('masks')],
    ['Alt+Shift+F7', () => handleToolChange('crop')],
    ['Alt+Shift+F8', () => handleToolChange('shortcuts')],
    ['Alt+Shift+F9', () => handleToolChange('presets')],
    ['Alt+Shift+F10', () => handleToolChange('history')],
    ['Alt+Shift+F11', () => handleToolChange('export')],
    ['Alt+Shift+F12', () => handleToolChange('explorer')],
    ['Alt+Shift+I', () => handleToolChange('info')],
    ['Alt+Shift+T', () => handleToolChange('trash')],
  ])

  const activeMask = masks.find((mask) => mask.id === activeMaskId) ?? null
  const refiningActiveMask = activeMask !== null &&
    (activeMask.type === 'subject' || activeMask.type === 'background' || activeMask.type === 'sky' || activeMask.type === 'object') &&
    refiningMaskId === activeMask.id
  const brushMaskId =
    activeTool === 'masks' && activeMask !== null && (activeMask.type === 'brush' || refiningActiveMask)
      ? activeMask.id
      : null
  const gradientMaskId =
    activeTool === 'masks' && activeMask?.type === 'linear' ? activeMask.id : null
  const radialMaskId =
    activeTool === 'masks' && activeMask?.type === 'radial' ? activeMask.id : null
  const overlayMaskId =
    activeTool === 'masks' && !maskOverlayHidden ? activeMaskId : null
  const objectMaskId =
    activeTool === 'masks' && activeMask?.type === 'object' && !refiningActiveMask ? activeMask.id : null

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

  useEffect(() => {
    if (startupActionHandled.current === startupAction) return
    startupActionHandled.current = startupAction
    void (async () => {
      try {
        if (startupAction === 'continue') await photoLibrary.resumeLastSession()
        else if (startupAction === 'directory') await photoLibrary.runAction('choose-folder')
      } finally {
        setExplorerReady(true)
      }
    })()
  }, [photoLibrary.resumeLastSession, photoLibrary.runAction, startupAction])

  const handleToolChange = (key: ToolKey) => {
    if (key === 'trash') {
      openTrash()
      return
    }
    if (key === 'info') {
      setInfoOpen((open) => !open)
      return
    }
    if (key === 'explorer' || key === 'history') {
      if (key === 'explorer' && dockedPanel !== 'explorer' && explorer.path === null) void explorer.openLocation('home')
      if (dockedPanel === key && !dockClosing) {
        setDockClosing(true)
      } else {
        // Switching replaces the content of a single dock immediately, even
        // if its previous panel was in the middle of its closing animation.
        setDockedPanel(key)
        setDockClosing(false)
      }
      return
    }
    if (activeTool === key) {
      setPanelClosing((closing) => !closing)
      return
    }
    setPanelClosing(false)
    setActiveTool(key)
  }

  const handleTrashBulkAction = (action: 'restore' | 'delete') => {
    if (trashRestoreBusy) return
    if (action === 'delete') {
      openTrash()
      setTrashBulkRequest((current) => ({ id: (current?.id ?? 0) + 1, action }))
      return
    }

    setTrashRestoreBusy(true)
    setTrashRestoreNotice(null)
    void (async () => {
      try {
        const results = await restoreTrashBatch(null, setTrashRestoreProgress)
        const restoredEntries: TrashEntry[] = []
        let failedCount = 0
        for (const result of results) {
          if (result.status === 'succeeded') restoredEntries.push(result.entry)
          else {
            failedCount += 1
            // A completed restore with a failed trash cleanup still needs metadata reconciliation.
            if (result.status === 'needsRecovery' && result.restoredEntry) {
              restoredEntries.push(result.restoredEntry)
            }
          }
        }
        notifyPhotosRestored(restoredEntries)
        await refreshTrashCount()
        const firstFailure = results.find((result) => result.status !== 'succeeded')
        if (failedCount > 0) logger.error('Some trash entries could not be restored', results.filter((result) => result.status !== 'succeeded'))
        setTrashRestoreNotice({
          color: failedCount > 0 ? 'red' : 'green',
          message: failedCount > 0
            ? `${t('trash.restoreSomeError', { count: failedCount })}${firstFailure ? ` ${firstFailure.message}` : ''}`
            : t('trash.restoreAllSuccess', { count: restoredEntries.length }),
        })
      } catch (error) {
        logger.error('Could not restore the trash batch', error)
        setTrashRestoreNotice({ color: 'red', message: t('trash.restoreBatchError', { reason: trashErrorMessage(error) }) })
      } finally {
        setTrashRestoreBusy(false)
        setTrashRestoreProgress(null)
      }
    })()
  }
  const clearTrashBulkRequest = useCallback(() => setTrashBulkRequest(null), [])

  const handleOpenFolder = () => {
    // Native dialog remains available next to the integrated explorer.
    void photoLibrary.runAction('choose-folder')
  }

  const handleSelectTreeFolder = (directory: string) => {
    // Keep the tree's current location and the photo library in step with the
    // folder the user clicked.
    void explorer.openPath(directory)
    void photoLibrary.openPath(directory)
  }

  // Folder changes made through the native dialog (or the welcome screen) are
  // reflected in the explorer. Only react to a *change* of the library folder:
  // browsing elsewhere in the explorer must not be pulled back to it.
  const syncedLibraryPath = useRef<string | null>(null)
  useEffect(() => {
    if (photoLibrary.loading) return
    if (photoLibrary.folderPath === syncedLibraryPath.current) return
    syncedLibraryPath.current = photoLibrary.folderPath
    if (photoLibrary.folderPath !== null && photoLibrary.folderPath !== explorer.path) {
      void explorer.openPath(photoLibrary.folderPath)
    }
  }, [photoLibrary.folderPath, photoLibrary.loading, explorer.path, explorer.openPath]);

  useEffect(() => {
    if(!trashRestoreNotice) 
      return

    const timer = setTimeout(() => {
      setTrashRestoreNotice(null);
    }, 5000);

    return () => clearTimeout(timer);
  }, [trashRestoreNotice]);

  const handleContinue = async () => {
    await photoLibrary.resumeLastSession()
    closeWelcome()
  }

  const handleNewDirectory = async () => {
    // A cancelled dialog leaves the library empty; the editor opens normally.
    await photoLibrary.runAction('choose-folder')
    closeWelcome()
  }

  return (
    <ContextMenuProvider borderRadius={12}>
        <PhotoActionsProvider library={photoLibrary}>
          <ColorSchemeSync appearance={mantineColorScheme} />
          <McpBridge photos={photoLibrary} presets={userPresets} />
          {showWelcome ? (
            <WelcomeScreen
              lastFolderPath={photoLibrary.lastFolderPath}
              lastPhotoPath={photoLibrary.lastPhotoPath}
              onContinue={handleContinue}
              onNewDirectory={handleNewDirectory}
              onOpenSettings={openSettings}
              onOpenEmpty={closeWelcome}
            />
          ) : (
            <main className="app-shell">
              {trashRestoreBusy && (
                <Notification title={t('trash.restoreAll')} withCloseButton={false} loading
                  style={{ position: 'fixed', top: 16, right: 16, zIndex: 3000, maxWidth: 440 }}>
                  {trashRestoreProgress && <TrashOperationProgress progress={trashRestoreProgress} />}
                </Notification>
              )}
              {trashRestoreNotice && (
                <Notification
                  color={trashRestoreNotice.color}
                  title={trashRestoreNotice.color === 'red' ? t('trash.errorTitle') : t('trash.restoreAll')}
                  onClose={() => setTrashRestoreNotice(null)}
                  style={{ position: 'fixed', top: 16, right: 16, zIndex: 3000, maxWidth: 440 }}
                >
                  {trashRestoreNotice.message}
                </Notification>
              )}
              <TopNavBar
                onOpenImage={() => fileInputRef.current?.click()}
                onOpenSettings={openSettings}
                onOpenAbout={openAbout}
                fullScreen={fullscreen}
                onToggleFullScreen={toggleFullscreen}
                menuPosition={preferences.menuPosition}
                navBarPosition={preferences.navBarPosition}
                photoLibrary={photoLibrary}
                styleOrder={preferences.navBarPosition === 'bottom' ? 2 : 0}
                disabled={previewsLoading}
              />
              <OpenImageButton fileInputRef={fileInputRef} />
              <div
                className="editor-layout"
                inert={previewsLoading}
                aria-busy={previewsLoading}
                style={{ order: preferences.carouselPosition === 'top' ? 2 : 1 }}
              >
                <div
                  className="editor-stage"
                  aria-label={t('app.editorArea')}
                  style={{ order: stageOrder }}
                >
                  <PathBar
                    explorer={explorer}
                    onOpenFolder={handleOpenFolder}
                    disabled={previewsLoading}
                  />
                  <HistoryPastNotice />
                  <div className="stage-viewport">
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
                      cropping={activeTool === 'crop' && !cropPreview}
                      brushMaskId={brushMaskId}
                      gradientMaskId={gradientMaskId}
                      radialMaskId={radialMaskId}
                      overlayMaskId={overlayMaskId}
                      objectMaskId={objectMaskId}
                    />
                    {activeTool === 'crop' && <CropOverlay />}
                    {activeTool === 'crop' && <HorizonOverlay />}
                    {gradientMaskId !== null && <GradientOverlay maskId={gradientMaskId} />}
                    {radialMaskId !== null && <RadialOverlay maskId={radialMaskId} />}
                    {objectMaskId !== null && <ObjectPromptOverlay maskId={objectMaskId} />}
                  </div>
                </div>
                {dockedPanel !== null && (
                  <aside
                    className={`${dockOnLeft ? 'adjustments-panel-shell-left' : 'adjustments-panel-shell-right'}${dockClosing ? ' adjustments-panel-shell-closing' : ''}`}
                    aria-label={dockedPanel === 'explorer' ? t('folderNav.explorer') : t('nav.history')}
                    style={{ order: dockOnLeft ? 0 : 2 }}
                    onAnimationEnd={(event) => {
                      if (dockClosing && event.target === event.currentTarget) {
                        setDockClosing(false)
                        setDockedPanel(null)
                      }
                    }}
                  >
                    {dockedPanel === 'explorer' ? (
                      <FileExplorer
                        explorer={explorer}
                        onSelectFolder={handleSelectTreeFolder}
                        onOpenFolder={handleOpenFolder}
                        onClose={() => setDockClosing(true)}
                        disabled={previewsLoading}
                      />
                    ) : (
                      <Suspense fallback={<Loader size="sm" />}>
                        <HistoryPanel onClose={() => setDockClosing(true)} />
                      </Suspense>
                    )}
                  </aside>
                )}
                {ActivePanel !== null && (
                  <aside
                    className={`${panelOnLeft ? 'adjustments-panel-shell-left' : 'adjustments-panel-shell-right'}${panelClosing ? ' adjustments-panel-shell-closing' : ''}`}
                    aria-label={t('app.toolPanel', { tool: t(`nav.${activeTool}`) })}
                    style={{ order: toolsOrder }}
                    onAnimationEnd={(event) => {
                      if (panelClosing && event.target === event.currentTarget) {
                        setPanelClosing(false)
                        setActiveTool(null)
                      }
                    }}
                  >
                    <Suspense fallback={<Loader size="sm" />}>
                      <ActivePanel
                        {...(activeTool === 'adjustments'
                          ? { valuePanel: adjustmentPanels, onValuePanelChange: setAdjustmentPanels }
                          : {})}
                      />
                    </Suspense>
                  </aside>
                )}
                <LateralNavBar
                  active={activeTool}
                  dockedPanel={dockClosing ? null : dockedPanel}
                  onChange={handleToolChange}
                  onTrashBulkAction={handleTrashBulkAction}
                  position={navSide}
                  disabled={previewsLoading}
                />
              </div>
              <PhotoStrip library={photoLibrary} onLoadingChange={setPreviewsLoading} position={preferences.carouselPosition} />
              <Modal
                opened={aboutOpened}
                onClose={closeAbout}
                title={t('topNav.about')}
                centered
                size="lg"
              >
                <DeferredContent opened={aboutOpened}><AboutModal /></DeferredContent>
              </Modal>
              <Modal
                opened={infoOpen}
                onClose={() => setInfoOpen(false)}
                title={t('info.title')}
                centered
                size={'lg'}
              >
                <DeferredContent opened={infoOpen}><InfoPanel /></DeferredContent>
              </Modal>
              <Modal
                opened={trashOpened}
                onClose={closeTrash}
                title={t('trash.title')}
                centered
                size="xl"
                radius="md"
                classNames={{ body: 'trash-modal-body' }}
                keepMounted
              >
                <DeferredContent opened={trashOpened}><TrashPanel
                  opened={trashOpened}
                  bulkRequest={trashBulkRequest}
                  onRestoreAll={() => handleTrashBulkAction('restore')}
                  restoringAll={trashRestoreBusy}
                  onBulkActionHandled={clearTrashBulkRequest}
                /></DeferredContent>
              </Modal>
            </main>
          )}
          <Modal
            opened={settingsOpened}
            onClose={closeSettings}
            title={t('topNav.settings')}
            centered
            size={showWelcome ? 620 : 1080}
            radius="md"
            classNames={{ body: 'settings-modal-body' }}
          >
            <DeferredContent opened={settingsOpened}><SettingsModal compact={showWelcome} /></DeferredContent>
          </Modal>
          <DeferredContent opened={userGuideOpened}><UserGuideModal opened={userGuideOpened} onClose={closeUserGuide} /></DeferredContent>
          <DeferredContent opened={importPicturesOpened}><ImportModalPictures
            opened={importPicturesOpened}
            onClose={closeImportPictures}
            onImported={(folderPath) => photoLibrary.openPath(folderPath)}
          /></DeferredContent>
        </PhotoActionsProvider>
      </ContextMenuProvider>
  )
}

export function EditorRuntime({ startupAction }: { startupAction: StartupAction }) {
  return (
    <EditorProvider>
      <EditorWindow startupAction={startupAction} />
    </EditorProvider>
  )
}
