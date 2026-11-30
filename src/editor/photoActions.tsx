import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContextMenuItemOptions } from 'mantine-contextmenu'
import { IconFileExport, IconZoomReset } from '@tabler/icons-react'
import { TrashIcon } from '@phosphor-icons/react'
import { FaPaste, FaStar } from 'react-icons/fa'
import { ConfirmDialog } from '../components/window/ConfirmDialog'
import { useEditor } from './editorContext'
import type { PhotoFile } from './photoLibrary'
import type { PhotoLibrary } from './usePhotoLibrary'
import { PHOTO_RESTORED_EVENT, PHOTOS_RESTORED_EVENT, type TrashEntry } from './trash'

const RATINGS_STORAGE_KEY = 'cosmiclights.photoRatings'

function readStoredRatings(): Record<string, number> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(RATINGS_STORAGE_KEY) ?? '{}')
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return {}
    return Object.fromEntries(
      Object.entries(stored).filter((entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isInteger(entry[1]) && entry[1] >= 1 && entry[1] <= 5,
      ),
    )
  } catch {
    return {}
  }
}

export interface PhotoMenuOptions {
  /** Photo the menu was opened on. Null when the canvas shows a photo outside the library. */
  photo: PhotoFile | null
  /** Index in the library array, needed before pasting/resetting a different photo. */
  index?: number
  /** Lets the filmstrip keep its multi-selection wording and trash handler. */
  trash?: { label: string; onRequest: () => void }
}

type TrashRequest = {
  photos: PhotoFile[]
  onMoved?: (paths: string[]) => void
}

interface PhotoActionsValue {
  ratings: Readonly<Record<string, number>>
  ratePhoto: (path: string, rating: number | null) => void
  requestTrash: (photos: PhotoFile[], onMoved?: (paths: string[]) => void) => void
  /** Menu for a specific photo (filmstrip slides). */
  buildContextMenu: (options: PhotoMenuOptions) => ContextMenuItemOptions[]
  /** Menu for the photo currently open in the canvas. */
  buildActivePhotoContextMenu: () => ContextMenuItemOptions[]
}

const PhotoActionsContext = createContext<PhotoActionsValue | null>(null)

/**
 * Owns the photo actions shared by the filmstrip and the canvas, so right-clicking
 * a thumbnail or the open image shows the very same menu. Menu items are built
 * from refs at click time: the memoized thumbnails do not re-render when a
 * rating, the edited flags or the open photo change.
 */
export function PhotoActionsProvider({ library, children }: { library: PhotoLibrary; children: ReactNode }) {
  const { t } = useTranslation(['common'])
  const editor = useEditor()
  const libraryRef = useRef(library)
  libraryRef.current = library
  // The whole editor value, including `t`, is read when the menu is built.
  const stateRef = useRef({ editor, t })
  stateRef.current = { editor, t }

  const [ratings, setRatings] = useState<Record<string, number>>(readStoredRatings)
  const ratingsRef = useRef(ratings)
  ratingsRef.current = ratings
  const [pendingTrash, setPendingTrash] = useState<TrashRequest | null>(null)
  const [sendingToTrash, setSendingToTrash] = useState(false)

  const ratePhoto = useCallback((path: string, rating: number | null) => {
    setRatings((current) => {
      const next = { ...current }
      if (rating === null) delete next[path]
      else next[path] = rating
      return next
    })
  }, [])

  const requestTrash = useCallback((photos: PhotoFile[], onMoved?: (paths: string[]) => void) => {
    if (photos.length === 0) return
    setPendingTrash({ photos, onMoved })
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(RATINGS_STORAGE_KEY, JSON.stringify(ratings))
    } catch {
      // Ratings still work for the current session if browser storage is unavailable.
    }
  }, [ratings])

  useEffect(() => {
    const handleRestored = (event: Event) => {
      const entry = (event as CustomEvent<TrashEntry>).detail
      if (entry.rating !== null) ratePhoto(entry.originalPath, entry.rating)
    }
    window.addEventListener(PHOTO_RESTORED_EVENT, handleRestored)
    return () => window.removeEventListener(PHOTO_RESTORED_EVENT, handleRestored)
  }, [ratePhoto])

  useEffect(() => {
    const handleRestored = (event: Event) => {
      const entries = (event as CustomEvent<TrashEntry[]>).detail
      for (const entry of entries) {
        if (entry.rating !== null) ratePhoto(entry.originalPath, entry.rating)
      }
    }
    window.addEventListener(PHOTOS_RESTORED_EVENT, handleRestored)
    return () => window.removeEventListener(PHOTOS_RESTORED_EVENT, handleRestored)
  }, [ratePhoto])

  const confirmMoveToTrash = useCallback(async () => {
    if (pendingTrash === null || sendingToTrash) return
    setSendingToTrash(true)
    try {
      const movedPaths = await libraryRef.current.movePhotosToTrash(
        pendingTrash.photos.map((photo) => photo.path),
        Object.fromEntries(pendingTrash.photos.map((photo) => [photo.path, ratingsRef.current[photo.path] ?? null])),
      )
      for (const path of movedPaths) ratePhoto(path, null)
      pendingTrash.onMoved?.(movedPaths)
      setPendingTrash(null)
    } catch {
      // The library exposes the translated failure in its inline error area.
      setPendingTrash(null)
    } finally {
      setSendingToTrash(false)
    }
  }, [pendingTrash, ratePhoto, sendingToTrash])

  const closeTrashConfirmation = useCallback(() => {
    if (!sendingToTrash) setPendingTrash(null)
  }, [sendingToTrash])

  const buildContextMenu = useCallback((options: PhotoMenuOptions): ContextMenuItemOptions[] => {
    const { photo, index, trash } = options
    const { editor: current, t: translate } = stateRef.current
    const path = photo?.path ?? null
    const rating = path === null ? undefined : ratingsRef.current[path]
    const edited = path === null
      ? current.activePhotoPath !== null && current.activePhotoEdited
      : path === current.activePhotoPath
        ? current.activePhotoEdited
        : current.editedPaths.has(path)

    // Copy/paste/reset act on the open photo, so a different slide must be
    // opened before those commands run. The canvas already has the right photo.
    const focusPhoto = async (): Promise<boolean> => {
      if (path === null || path === current.activePhotoPath) return true
      if (index === undefined || libraryRef.current.photos[index]?.path !== path) return false
      await libraryRef.current.selectPhoto(index)
      return stateRef.current.editor.activePhotoPath === path
    }

    return [
      {
        key: 'copyadjustements',
        icon: <IconFileExport size="1.5rem" />,
        title: translate('contextMenu.copyAdjustments'),
        disabled: current.isDenoising,
        onClick: () => void current.copyAdjustments(
          path !== null && path !== stateRef.current.editor.activePhotoPath ? path : undefined,
        ),
      },
      {
        key: 'pasteadjustments',
        icon: <FaPaste size="1.5rem" />,
        title: translate('contextMenu.pasteAdjustments'),
        disabled: !current.hasCopiedAdjustments || current.isDenoising,
        onClick: () => {
          void (async () => {
            if (await focusPhoto()) stateRef.current.editor.pasteAdjustments()
          })()
        },
      },
      {
        key: 'rating',
        icon: <FaStar size="1.5rem" />,
        title: translate('contextMenu.rating'),
        disabled: path === null || current.isDenoising,
        items: [
          ...[1, 2, 3, 4, 5].map((value) => ({
            key: `rating-${value}`,
            title: `${value} ${'★'.repeat(value)}${rating === value ? ' ✓' : ''}`,
            onClick: () => path !== null && ratePhoto(path, value),
          })),
          {
            key: 'clear-rating',
            title: translate('contextMenu.clearRating'),
            onClick: () => path !== null && ratePhoto(path, null),
          },
        ],
      },
      {
        key: 'reset-adjustments',
        icon: <IconZoomReset size="1.5rem" />,
        title: translate('contextMenu.resetAdjustments'),
        disabled: !edited || current.isDenoising,
        onClick: () => {
          void (async () => {
            if (await focusPhoto()) stateRef.current.editor.openResetDialog()
          })()
        },
      },
      {
        key: 'deletepicture',
        icon: <TrashIcon size="1.5rem" />,
        title: trash?.label ?? translate('contextMenu.moveToTrash'),
        disabled: (path === null && trash === undefined) || current.isDenoising,
        onClick: () => {
          if (trash !== undefined) trash.onRequest()
          else if (photo !== null) requestTrash([photo])
        },
      },
    ]
  }, [ratePhoto, requestTrash])

  const buildActivePhotoContextMenu = useCallback((): ContextMenuItemOptions[] => {
    const library = libraryRef.current
    const path = stateRef.current.editor.activePhotoPath
    const index = path === null ? -1 : library.photos.findIndex((photo) => photo.path === path)
    return buildContextMenu({
      photo: index >= 0 ? library.photos[index] : null,
      index: index >= 0 ? index : undefined,
    })
  }, [buildContextMenu])

  const value = useMemo<PhotoActionsValue>(() => ({
    ratings,
    ratePhoto,
    requestTrash,
    buildContextMenu,
    buildActivePhotoContextMenu,
  }), [ratings, ratePhoto, requestTrash, buildContextMenu, buildActivePhotoContextMenu])

  return (
    <PhotoActionsContext.Provider value={value}>
      {children}
      <ConfirmDialog
        opened={pendingTrash !== null}
        onClose={closeTrashConfirmation}
        onConfirm={() => void confirmMoveToTrash()}
        title={t(pendingTrash?.photos.length === 1 ? 'confirm.movePhotoToTrashTitle' : 'confirm.movePhotosToTrashTitle')}
        message={pendingTrash?.photos.length === 1
          ? t('confirm.movePhotoToTrashMessage', { name: pendingTrash.photos[0].name })
          : t('confirm.movePhotoToTrashMessage', { count: pendingTrash?.photos.length ?? 0 })}
        confirmLabel={t('confirm.moveToTrash')}
        cancelLabel={t('confirm.cancel')}
        confirmColor="orange"
        loading={sendingToTrash}
      />
    </PhotoActionsContext.Provider>
  )
}

export function usePhotoActions(): PhotoActionsValue {
  const value = use(PhotoActionsContext)
  if (value === null) throw new Error('usePhotoActions must be used inside PhotoActionsProvider')
  return value
}
