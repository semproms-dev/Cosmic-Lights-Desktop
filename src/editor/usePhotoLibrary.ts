import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { basename, homeDir, join, pictureDir } from '@tauri-apps/api/path'
import { open as openDirectoryDialog } from '@tauri-apps/plugin-dialog'
import { readDir } from '@tauri-apps/plugin-fs'
import { useTranslation } from 'react-i18next'
import {
  isRawPhotoName,
  isSupportedPhotoName,
} from '../components/canvas/rawFormats'
import { logger } from '../logger'
import { markFolderPerf, startFolderPerf } from './folderPerf'
import { useEditorStatus } from './editorContext'
import { isBrowsableDirectory, isNestedPath, remapNestedPath } from './explorerPaths'
import { FOLDER_RENAMED_EVENT, type FolderRenamedDetail } from './pathEvents'
import { photoPreviewBitmap, readPhotoFile, type PhotoFile } from './photoLibrary'
import { PHOTO_RESTORED_EVENT, PHOTOS_RESTORED_EVENT, moveTrashBatch, type TrashProgress, type TrashEntry } from './trash'

const LAST_FOLDER_KEY = 'cosmiclights.lastPhotoDirectory'
const LAST_PHOTO_KEY = 'cosmiclights.lastPhoto'

export type PhotoLibraryAction = 'home' | 'recent' | 'images' | 'choose-folder'

export interface PhotoLibrary {
  folderPath: string | null
  folderName: string | null
  photos: PhotoFile[]
  selectedIndex: number
  loading: boolean
  /** Persisted session, read on startup for the welcome screen. */
  lastFolderPath: string | null
  lastPhotoPath: string | null
  /** Translation key of the last failure, shown inline by the strip. */
  errorKey: string | null
  runAction: (action: PhotoLibraryAction) => Promise<void>
  resumeLastSession: () => Promise<void>
  clearFolder: () => void
  openPath: (path: string, restorePhoto?: boolean) => Promise<void>
  openPathChecked: (path: string) => Promise<number>
  selectPhoto: (index: number) => Promise<void>
  /** Renames one photo (and its sidecar) without leaving the folder. */
  renamePhoto: (photoPath: string, nextName: string) => Promise<PhotoFile>
  movePhotoToTrash: (photoPath: string, rating: number | null, tags?: string[]) => Promise<void>
  movePhotosToTrash: (photoPaths: string[], ratings: Record<string, number | null>, tags: Record<string, string[]>, onProgress?: (progress: TrashProgress) => void) => Promise<string[]>
}

/**
 * Browses one directory at a time and feeds the selected photo to the editor.
 *
 * The native dialog grants access to the chosen folder, the Rust side extends
 * both the fs and asset scopes for it, and `readDir` supplies the photo list.
 * Every photo — RAW or developed — gets a tiny JPEG thumbnail on demand (see
 * `photoThumbnail`), shared with the editor as the first frame of a photo.
 */
export function usePhotoLibrary(): PhotoLibrary {
  const { t } = useTranslation(['common'])
  const {
    loadImage,
    syncEditedPaths,
    activePhotoPath,
    clearImage,
    flushActivePhoto,
    refreshTrashCount,
    rekeyPhotoPath,
    rekeyPhotoFolder,
  } = useEditorStatus()
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [folderName, setFolderName] = useState<string | null>(null)
  const [photos, setPhotos] = useState<PhotoFile[]>([])
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const [loading, setLoading] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [lastFolderPath, setLastFolderPath] = useState<string | null>(() => {
    const saved = localStorage.getItem(LAST_FOLDER_KEY)
    return saved !== null && isBrowsableDirectory(saved) ? saved : null
  })
  const [lastPhotoPath, setLastPhotoPath] = useState<string | null>(() =>
    localStorage.getItem(LAST_PHOTO_KEY),
  )
  const folderRequest = useRef(0)
  const photoRequest = useRef(0)

  /**
   * Decodes one photo into the editor; stale replies from slower files are
   * ignored. The preview is requested first (from the strip's tiny JPEG cache)
   * and the full bytes are only read once something is already on screen.
   */
  const loadPhoto = useCallback(
    async (photo: PhotoFile, index: number): Promise<void> => {
      const request = ++photoRequest.current
      setSelectedIndex(index)
      setErrorKey(null)
      try {
        await loadImage(
          () => readPhotoFile(photo),
          () => request === photoRequest.current,
          async () => {
            const bitmap = await photoPreviewBitmap(photo)
            return bitmap === null
              ? null
              : {
                  bitmap,
                  fileName: photo.name,
                  source: photo.isRaw ? 'raw' : 'developed',
                }
          },
          { sidecarPath: photo.path },
        )
        if (request !== photoRequest.current) return
        localStorage.setItem(LAST_PHOTO_KEY, photo.path)
        setLastPhotoPath(photo.path)
      } catch (error) {
        if (request !== photoRequest.current) return
        logger.error(`could not open ${photo.name}`, error)
        setSelectedIndex(-1)
        setErrorKey('folderNav.photoError')
      }
    },
    [loadImage],
  )

  const openPath = useCallback(
    async (path: string, restorePhoto = false, onOpened?: (count: number) => void): Promise<void> => {
      if (!isTauri()) {
        setErrorKey('folderNav.desktopOnly')
        return
      }
      if (!isBrowsableDirectory(path)) {
        setErrorKey('folderNav.pathNotAllowed')
        return
      }
      startFolderPerf()
      const request = ++folderRequest.current
      setLoading(true)
      setErrorKey(null)
      try {
        // The chosen directory is added to both the fs and the asset scope by
        // the backend, so the frontend never needs a broad, permanent scope.
        const grantStartedAt = performance.now()
        await invoke<void>('grant_photo_directory', { path })
        markFolderPerf('folder-scope-ready', {
          phaseMs: Math.round((performance.now() - grantStartedAt) * 10) / 10,
        })
        const listingStartedAt = performance.now()
        const entries = await readDir(path)
        const supported = entries
          .filter((entry) => entry.isFile && isSupportedPhotoName(entry.name))
          .sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
          )
        markFolderPerf('directory-listed', {
          phaseMs: Math.round((performance.now() - listingStartedAt) * 10) / 10,
          entries: entries.length,
          supportedPhotos: supported.length,
        })
        const pathsStartedAt = performance.now()
        const found: PhotoFile[] = await Promise.all(
          supported.map(async (entry) => ({
            path: await join(path, entry.name),
            name: entry.name,
            isRaw: isRawPhotoName(entry.name),
            ratings: [],
          })),
        )
        markFolderPerf('photo-list-ready', {
          phaseMs: Math.round((performance.now() - pathsStartedAt) * 10) / 10,
          photos: found.length,
          rawPhotos: found.filter((photo) => photo.isRaw).length,
        })
        if (request !== folderRequest.current) return

        setFolderPath(path)
        setFolderName(await basename(path))
        setPhotos(found)
        localStorage.setItem(LAST_FOLDER_KEY, path)
        setLastFolderPath(path)
        if (found.length > 0) {
          // Resuming a session returns to the last photo; opening a directory
          // always starts at the beginning.
          const previous = restorePhoto ? localStorage.getItem(LAST_PHOTO_KEY) : null
          const restored = previous === null ? -1 : found.findIndex((p) => p.path === previous)
          const index = restored >= 0 ? restored : 0
          await loadPhoto(found[index], index)
          markFolderPerf('selected-photo-load-returned')
          // Give the selected photo's preview and full decode first use of the
          // filesystem. The strip's edited markers can fill in afterwards.
          if (request === folderRequest.current) {
            void syncEditedPaths(found.map((photo) => photo.path))
          }
        } else {
          setSelectedIndex(-1)
        }
        if (request === folderRequest.current) onOpened?.(found.length)
      } catch (error) {
        if (request !== folderRequest.current) return
        markFolderPerf('open-failed')
        logger.error(`could not list ${path}`, error)
        setErrorKey('folderNav.loadError')
      } finally {
        if (request === folderRequest.current) {
          markFolderPerf('open-finished')
          setLoading(false)
        }
      }
    },
    [loadPhoto, syncEditedPaths],
  )

  const openFolder = useCallback(async (): Promise<void> => {
    try {
      const selected = await openDirectoryDialog({
        directory: true,
        multiple: false,
        title: t('folderNav.chooseFolder'),
      })
      if (typeof selected === 'string') await openPath(selected)
    } catch (error) {
      logger.error('the folder dialog failed', error)
      setErrorKey('folderNav.loadError')
    }
  }, [openPath, t])

  const runAction = useCallback(
    async (action: PhotoLibraryAction): Promise<void> => {
      if (!isTauri()) {
        setErrorKey('folderNav.desktopOnly')
        return
      }
      try {
        switch (action) {
          case 'choose-folder':
            await openFolder()
            return
          case 'images':
            await openPath(await pictureDir())
            return
          case 'home':
            await openPath(await homeDir())
            return
          case 'recent': {
            const last = localStorage.getItem(LAST_FOLDER_KEY)
            if (last !== null && isBrowsableDirectory(last)) await openPath(last, true)
            else await openFolder()
            return
          }
        }
      } catch (error) {
        logger.error(`folder action ${action} failed`, error)
        setErrorKey('folderNav.loadError')
      }
    },
    [openFolder, openPath],
  )

  /** Reopens the persisted directory and the photo that was active in it. */
  const resumeLastSession = useCallback(async (): Promise<void> => {
    const path = localStorage.getItem(LAST_FOLDER_KEY)
    if (path === null) return
    await openPath(path, true)
  }, [openPath])

  const clearFolder = useCallback((): void => {
    folderRequest.current += 1
    photoRequest.current += 1
    setFolderPath(null)
    setFolderName(null)
    setPhotos([])
    setSelectedIndex(-1)
    setErrorKey(null)
  }, [])

  // Keep the UI's inline errors while giving automation an explicit outcome.
  const openPathChecked = useCallback(async (path: string): Promise<number> => {
    let photoCount: number | undefined
    await openPath(path, false, (count) => { photoCount = count })
    if (photoCount === undefined) throw new Error(`Could not open folder: ${path}`)
    return photoCount
  }, [openPath])

  const selectPhoto = useCallback(
    async (index: number): Promise<void> => {
      const photo = photos[index]
      if (photo === undefined || index === selectedIndex) return
      await loadPhoto(photo, index)
    },
    [loadPhoto, photos, selectedIndex],
  )

  const renamePhoto = useCallback(
    async (photoPath: string, nextName: string): Promise<PhotoFile> => {
      if (!isTauri()) {
        setErrorKey('folderNav.desktopOnly')
        throw new Error('Renaming photos is only available in the desktop app')
      }
      if (folderPath === null) throw new Error('There is no open photo folder')
      const photo = photos.find((candidate) => candidate.path === photoPath)
      if (photo === undefined) throw new Error('The photo is no longer in the open folder')
      const name = nextName.trim()
      if (name === '') throw new Error('The file name cannot be empty')
      if (name === photo.name) return photo

      setErrorKey(null)
      try {
        // The renamed sidecar must include the latest edits, and the autosave
        // timer must not recreate the old file after the disk rename.
        if (activePhotoPath === photoPath) await flushActivePhoto()
        const renamed = await invoke<{ path: string; name: string }>('rename_photo', {
          photoPath,
          folderPath,
          newName: name,
        })
        const nextPhoto: PhotoFile = { ...photo, path: renamed.path, name: renamed.name }
        setPhotos((current) =>
          current.map((candidate) => candidate.path === photoPath ? nextPhoto : candidate),
        )
        rekeyPhotoPath(photoPath, nextPhoto.path, nextPhoto.name)
        if (localStorage.getItem(LAST_PHOTO_KEY) === photoPath) {
          localStorage.setItem(LAST_PHOTO_KEY, nextPhoto.path)
          setLastPhotoPath(nextPhoto.path)
        }
        return nextPhoto
      } catch (error) {
        logger.error(`could not rename ${photo.name}`, error)
        setErrorKey('folderNav.renameError')
        throw error
      }
    },
    [activePhotoPath, flushActivePhoto, folderPath, photos, rekeyPhotoPath],
  )

  const movePhotosToTrash = useCallback(
    async (photoPaths: string[], ratings: Record<string, number | null>, tags: Record<string, string[]>, onProgress?: (progress: TrashProgress) => void): Promise<string[]> => {
      if (!isTauri()) {
        setErrorKey('folderNav.desktopOnly')
        throw new Error('Moving photos to the trash is only available in the desktop app')
      }
      if (folderPath === null) throw new Error('There is no open photo folder')
      const requestedPaths = new Set(photoPaths)
      const targets = photos.filter((photo) => requestedPaths.has(photo.path))
      if (targets.length === 0) throw new Error('The selected photos are no longer in the open folder')

      setErrorKey(null)
      const selectedPath = photos[selectedIndex]?.path ?? null
      const activeIsTarget = activePhotoPath !== null && requestedPaths.has(activePhotoPath)

      // Flush the active sidecar before its photo or settings file are moved.
      if (activeIsTarget) await flushActivePhoto()

      const results = await moveTrashBatch(folderPath, targets.map((photo) => ({
        photoPath: photo.path,
        rating: ratings[photo.path] ?? null,
        tags: tags[photo.path] ?? [],
      })), onProgress).catch((error: unknown) => {
        setErrorKey('folderNav.trashError')
        throw error
      })
      const movedPaths: string[] = []
      let failedCount = 0
      for (const result of results) {
        if (result.status === 'succeeded') movedPaths.push(result.photoPath)
        else {
          logger.error(`could not move ${result.photoPath} to the CosmicLights trash (${result.status})`, result.message)
          failedCount += 1
        }
      }

      if (movedPaths.length === 0) {
        setErrorKey('folderNav.trashError')
        return []
      }

      const movedSet = new Set(movedPaths)
      const nextPhotos = photos.filter((photo) => !movedSet.has(photo.path))
      setPhotos(nextPhotos)
      await refreshTrashCount()
      if (activeIsTarget && movedSet.has(activePhotoPath!)) {
        if (nextPhotos.length > 0) {
          const oldActiveIndex = photos.findIndex((photo) => photo.path === activePhotoPath)
          const nextPhoto = nextPhotos.find((photo) => photos.indexOf(photo) >= oldActiveIndex)
            ?? [...nextPhotos].reverse().find((photo) => photos.indexOf(photo) < oldActiveIndex)
          const nextSelectedIndex = nextPhoto === undefined ? 0 : nextPhotos.indexOf(nextPhoto)
          await loadPhoto(nextPhotos[nextSelectedIndex], nextSelectedIndex)
        } else {
          localStorage.removeItem(LAST_PHOTO_KEY)
          setLastPhotoPath(null)
          setSelectedIndex(-1)
          clearImage()
        }
      } else if (selectedPath !== null && nextPhotos.some((photo) => photo.path === selectedPath)) {
        setSelectedIndex(nextPhotos.findIndex((photo) => photo.path === selectedPath))
      } else if (nextPhotos.length > 0) {
        const nextSelectedIndex = Math.min(selectedIndex, nextPhotos.length - 1)
        setSelectedIndex(nextSelectedIndex)
      } else {
        setSelectedIndex(-1)
      }

      if (failedCount > 0) {
        setErrorKey('folderNav.partialTrashError')
      }
      return movedPaths
    },
    [activePhotoPath, clearImage, flushActivePhoto, folderPath, loadPhoto, photos, refreshTrashCount, selectedIndex],
  )

  const movePhotoToTrash = useCallback(
    async (photoPath: string, rating: number | null, tags: string[] = []): Promise<void> => {
      const moved = await movePhotosToTrash([photoPath], { [photoPath]: rating }, { [photoPath]: tags })
      if (!moved.includes(photoPath)) throw new Error('Could not move the selected photo to trash')
    },
    [movePhotosToTrash],
  )

  // A restored item may belong to the folder currently shown in the filmstrip.
  // Reload it so the restored file reappears without requiring a manual reopen.
  useEffect(() => {
    if (folderPath === null) return
    const normalizePath = (path: string) => path.replace(/[\\/]+$/, '').toLocaleLowerCase()
    const handleRestored = (event: Event) => {
      const entry = (event as CustomEvent<TrashEntry>).detail
      const separator = Math.max(entry.originalPath.lastIndexOf('/'), entry.originalPath.lastIndexOf('\\'))
      const restoredFolder = separator > 0 ? entry.originalPath.slice(0, separator) : entry.originalPath
      if (normalizePath(restoredFolder) === normalizePath(folderPath)) void openPath(folderPath, true)
    }
    const handleRestoredBatch = (event: Event) => {
      const entries = (event as CustomEvent<TrashEntry[]>).detail
      if (entries.some((entry) => {
        const separator = Math.max(entry.originalPath.lastIndexOf('/'), entry.originalPath.lastIndexOf('\\'))
        const restoredFolder = separator > 0 ? entry.originalPath.slice(0, separator) : entry.originalPath
        return normalizePath(restoredFolder) === normalizePath(folderPath)
      })) void openPath(folderPath, true)
    }
    window.addEventListener(PHOTO_RESTORED_EVENT, handleRestored)
    window.addEventListener(PHOTOS_RESTORED_EVENT, handleRestoredBatch)
    return () => {
      window.removeEventListener(PHOTO_RESTORED_EVENT, handleRestored)
      window.removeEventListener(PHOTOS_RESTORED_EVENT, handleRestoredBatch)
    }
  }, [folderPath, openPath])

  // Renaming a folder from the explorer changes every path below it. Remap the
  // open library, the persisted session and the editor paths in place instead of
  // reloading the folder, so the current photo and its unsaved edits survive.
  useEffect(() => {
    const handleRenamed = async (event: Event): Promise<void> => {
      const { previousPath, nextPath } = (event as CustomEvent<FolderRenamedDetail>).detail
      if (previousPath === nextPath) return

      const storedFolder = localStorage.getItem(LAST_FOLDER_KEY)
      if (storedFolder !== null) {
        const mapped = remapNestedPath(storedFolder, previousPath, nextPath)
        if (mapped !== storedFolder) localStorage.setItem(LAST_FOLDER_KEY, mapped)
      }
      setLastFolderPath((current) => current === null ? null : remapNestedPath(current, previousPath, nextPath))

      const storedPhoto = localStorage.getItem(LAST_PHOTO_KEY)
      if (storedPhoto !== null) {
        const mapped = remapNestedPath(storedPhoto, previousPath, nextPath)
        if (mapped !== storedPhoto) localStorage.setItem(LAST_PHOTO_KEY, mapped)
      }
      setLastPhotoPath((current) => current === null ? null : remapNestedPath(current, previousPath, nextPath))

      if (folderPath === null) return
      const mappedFolder = remapNestedPath(folderPath, previousPath, nextPath)
      if (mappedFolder === folderPath) return

      setFolderPath(mappedFolder)
      if (folderPath === previousPath) {
        setFolderName(mappedFolder.split(/[\\/]/).filter(Boolean).pop() ?? mappedFolder)
      }
      setPhotos((current) => current.map((photo) => {
        const mapped = remapNestedPath(photo.path, previousPath, nextPath)
        return mapped === photo.path ? photo : { ...photo, path: mapped }
      }))
      rekeyPhotoFolder(previousPath, nextPath)
      // The old grant points at a path that no longer exists; grant the new one
      // before writing anything so autosaves and later folder reads keep working.
      try {
        await invoke<void>('grant_photo_directory', { path: mappedFolder })
      } catch (error) {
        logger.warn(`could not grant access to ${mappedFolder}: ${String(error)}`)
      }
      // A pending autosave may have raced the rename. Persist the in-memory
      // state again, now against the renamed sidecar path.
      if (activePhotoPath !== null && isNestedPath(activePhotoPath, previousPath)) {
        await flushActivePhoto()
      }
    }
    window.addEventListener(FOLDER_RENAMED_EVENT, handleRenamed)
    return () => window.removeEventListener(FOLDER_RENAMED_EVENT, handleRenamed)
  }, [activePhotoPath, flushActivePhoto, folderPath, rekeyPhotoFolder])

  return {
    folderPath,
    folderName,
    photos,
    selectedIndex,
    loading,
    lastFolderPath,
    lastPhotoPath,
    errorKey,
    runAction,
    resumeLastSession,
    clearFolder,
    openPath,
    openPathChecked,
    selectPhoto,
    renamePhoto,
    movePhotoToTrash,
    movePhotosToTrash,
  }
}
