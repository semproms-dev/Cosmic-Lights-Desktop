import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ContextMenuItemOptions } from 'mantine-contextmenu'
import { IconEdit, IconFileExport, IconX, IconZoomReset } from '@tabler/icons-react'
import { FolderIcon, TagIcon, TagSimpleIcon, TrashIcon } from '@phosphor-icons/react'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { ActionIcon, Badge, Button, Group, Modal, Text, TextInput } from '@mantine/core'
import { FaPaste, FaStar } from 'react-icons/fa'
import { TrashPerformanceControls } from '../components/window/TrashPerformanceControls'
import { TrashOperationProgress } from '../components/window/TrashOperationProgress'
import { ConfirmDialog } from '../components/window/ConfirmDialog'
import { useEditorStatus } from './editorContext'
import { remapNestedPath } from './explorerPaths'
import { FOLDER_RENAMED_EVENT, type FolderRenamedDetail } from './pathEvents'
import type { PhotoFile } from './photoLibrary'
import type { PhotoLibrary } from './usePhotoLibrary'
import { PHOTO_RESTORED_EVENT, PHOTOS_RESTORED_EVENT, type TrashProgress, type TrashEntry } from './trash'

const RATINGS_STORAGE_KEY = 'cosmiclights.photoRatings'
const TAGS_STORAGE_KEY = 'cosmiclights.photoTags'

/** Splits `photo.CR2` into its base name and extension (dot included). */
function splitPhotoName(name: string): { base: string; extension: string } {
  const dot = name.lastIndexOf('.')
  return dot > 0
    ? { base: name.slice(0, dot), extension: name.slice(dot) }
    : { base: name, extension: '' }
}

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

function readStoredTags(): Record<string, string[]> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(TAGS_STORAGE_KEY) ?? '{}')
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return {}
    const result: Record<string, string[]> = {}
    for (const [path, value] of Object.entries(stored)) {
      // Older versions saved a single string; migrate it transparently.
      const values = typeof value === 'string' ? [value] : Array.isArray(value) ? value : []
      const tags = values.filter((tag): tag is string => typeof tag === 'string')
        .map((tag) => tag.trim()).filter(Boolean)
      if (tags.length > 0) result[path] = [...new Set(tags)]
    }
    return result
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
  tags: Readonly<Record<string, string[]>>
  ratePhoto: (path: string, rating: number | null) => void
  requestTrash: (photos: PhotoFile[], onMoved?: (paths: string[]) => void) => void
  /** Opens the rename dialog for one photo. */
  requestRename: (photo: PhotoFile) => void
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
  const editor = useEditorStatus()
  const libraryRef = useRef(library)
  libraryRef.current = library
  // The whole editor value, including `t`, is read when the menu is built.
  const stateRef = useRef({ editor, t })
  stateRef.current = { editor, t }

  const [ratings, setRatings] = useState<Record<string, number>>(readStoredRatings)
  const ratingsRef = useRef(ratings)
  ratingsRef.current = ratings
  const [tags, setTags] = useState<Record<string, string[]>>(readStoredTags)
  const tagsRef = useRef(tags)
  tagsRef.current = tags
  const [pendingTrash, setPendingTrash] = useState<TrashRequest | null>(null)
  const [sendingToTrash, setSendingToTrash] = useState(false)
  const [trashProgress, setTrashProgress] = useState<TrashProgress | null>(null)
  const [pendingRename, setPendingRename] = useState<PhotoFile | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [tagPhoto, setTagPhoto] = useState<PhotoFile | null>(null)
  const [tagDraft, setTagDraft] = useState('')
  const [tagListDraft, setTagListDraft] = useState<string[]>([])
  const [tagSaveError, setTagSaveError] = useState(false)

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

  const requestRename = useCallback((photo: PhotoFile) => {
    setRenameDraft(splitPhotoName(photo.name).base)
    setRenameError(null)
    setPendingRename(photo)
  }, [])

  const requestTag = useCallback((photo: PhotoFile) => {
    setTagSaveError(false)
    setTagDraft('')
    setTagListDraft([...(tagsRef.current[photo.path] ?? [])])
    setTagPhoto(photo)
  }, [])

  const saveTag = useCallback(() => {
    if (tagPhoto === null) return
    const newTag = tagDraft.trim()
    const nextTags = [...tagListDraft]
    if (newTag !== '' && !nextTags.some((tag) => tag.toLocaleLowerCase() === newTag.toLocaleLowerCase())) {
      nextTags.push(newTag)
    }
    const next = { ...tagsRef.current }
    if (nextTags.length === 0) delete next[tagPhoto.path]
    else next[tagPhoto.path] = nextTags
    // Keep the menu builder current immediately; it reads this ref when the
    // next context menu is opened, including on memoized filmstrip items.
    try {
      localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      setTagSaveError(true)
      return
    }
    tagsRef.current = next
    setTags(next)
    setTagPhoto(null)
  }, [tagDraft, tagListDraft, tagPhoto])

  const closeRename = useCallback(() => {
    if (!renaming) setPendingRename(null)
  }, [renaming])

  const confirmRename = useCallback(async () => {
    if (pendingRename === null || renaming) return
    const { extension } = splitPhotoName(pendingRename.name)
    let base = renameDraft.trim()
    // Accept a pasted full name too, without turning it into "photo.CR2.CR2".
    if (extension !== '' && base.toLocaleLowerCase().endsWith(extension.toLocaleLowerCase())) {
      base = base.slice(0, -extension.length).trim()
    }
    if (base === '') {
      setRenameError(t('folderNav.renameEmpty'))
      return
    }

    setRenaming(true)
    setRenameError(null)
    try {
      const renamed = await libraryRef.current.renamePhoto(pendingRename.path, `${base}${extension}`)
      if (renamed.path !== pendingRename.path) {
        setRatings((current) => {
          if (!(pendingRename.path in current)) return current
          const next = { ...current }
          next[renamed.path] = next[pendingRename.path]
          delete next[pendingRename.path]
          return next
        })
        setTags((current) => {
          if (!(pendingRename.path in current)) return current
          const next = { ...current }
          next[renamed.path] = next[pendingRename.path]
          delete next[pendingRename.path]
          return next
        })
      }
      setPendingRename(null)
    } catch (error) {
      console.error('could not rename photo', error)
      setRenameError(t('folderNav.renameError'))
    } finally {
      setRenaming(false)
    }
  }, [pendingRename, renameDraft, renaming, t])

  const renameExtension = pendingRename === null ? '' : splitPhotoName(pendingRename.name).extension

  useEffect(() => {
    try {
      localStorage.setItem(RATINGS_STORAGE_KEY, JSON.stringify(ratings))
    } catch {
      // Ratings still work for the current session if browser storage is unavailable.
    }
  }, [ratings])

  useEffect(() => {
    try {
      localStorage.setItem(TAGS_STORAGE_KEY, JSON.stringify(tags))
    } catch {
      // Tags remain available for the current session if browser storage is unavailable.
    }
  }, [tags])

  // Ratings are keyed by absolute path, so a folder rename must move every
  // value below the old prefix or the stars would silently disappear.
  useEffect(() => {
    const handleRenamed = (event: Event) => {
      const { previousPath, nextPath } = (event as CustomEvent<FolderRenamedDetail>).detail
      if (previousPath === nextPath) return
      setRatings((current) => {
        let changed = false
        const next: Record<string, number> = {}
        for (const [path, rating] of Object.entries(current)) {
          const mapped = remapNestedPath(path, previousPath, nextPath)
          if (mapped !== path) changed = true
          next[mapped] = rating
        }
        return changed ? next : current
      })
      setTags((current) => {
        let changed = false
        const next: Record<string, string[]> = {}
        for (const [path, tag] of Object.entries(current)) {
          const mapped = remapNestedPath(path, previousPath, nextPath)
          if (mapped !== path) changed = true
          next[mapped] = tag
        }
        return changed ? next : current
      })
    }
    window.addEventListener(FOLDER_RENAMED_EVENT, handleRenamed)
    return () => window.removeEventListener(FOLDER_RENAMED_EVENT, handleRenamed)
  }, [])

  useEffect(() => {
    const handleRestored = (event: Event) => {
      const entry = (event as CustomEvent<TrashEntry>).detail
      if (entry.rating !== null) ratePhoto(entry.originalPath, entry.rating)
      setTags((current) => {
        const next = { ...current }
        if (entry.tags?.length) next[entry.originalPath] = entry.tags
        else delete next[entry.originalPath]
        return next
      })
    }
    window.addEventListener(PHOTO_RESTORED_EVENT, handleRestored)
    return () => window.removeEventListener(PHOTO_RESTORED_EVENT, handleRestored)
  }, [ratePhoto])

  useEffect(() => {
    const handleRestored = (event: Event) => {
      const entries = (event as CustomEvent<TrashEntry[]>).detail
      setRatings((current) => {
        const next = { ...current }
        for (const entry of entries) {
          if (entry.rating !== null) next[entry.originalPath] = entry.rating
        }
        return next
      })
      setTags((current) => {
        const next = { ...current }
        for (const entry of entries) {
          if (entry.tags?.length) next[entry.originalPath] = entry.tags
          else delete next[entry.originalPath]
        }
        return next
      })
    }
    window.addEventListener(PHOTOS_RESTORED_EVENT, handleRestored)
    return () => window.removeEventListener(PHOTOS_RESTORED_EVENT, handleRestored)
  }, [ratePhoto])

  const confirmMoveToTrash = useCallback(async () => {
    if (pendingTrash === null || sendingToTrash) return
    setSendingToTrash(true)
    setTrashProgress({ completed: 0, total: pendingTrash.photos.length, failed: 0 })
    try {
      const movedPaths = await libraryRef.current.movePhotosToTrash(
        pendingTrash.photos.map((photo) => photo.path),
        Object.fromEntries(pendingTrash.photos.map((photo) => [photo.path, ratingsRef.current[photo.path] ?? null])),
        Object.fromEntries(pendingTrash.photos.map((photo) => [photo.path, tagsRef.current[photo.path] ?? []])),
        setTrashProgress,
      )
      setRatings((current) => {
        const next = { ...current }
        for (const path of movedPaths) delete next[path]
        return next
      })
      setTags((current) => {
        const next = { ...current }
        for (const path of movedPaths) delete next[path]
        return next
      })
      pendingTrash.onMoved?.(movedPaths)
      setPendingTrash(null)
    } catch {
      // The library exposes the translated failure in its inline error area.
      setPendingTrash(null)
    } finally {
      setSendingToTrash(false)
      setTrashProgress(null)
    }
  }, [pendingTrash, sendingToTrash])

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

    const openFolder = async (path: string): Promise<void> => {
      try {
        await revealItemInDir(path)
      } catch (error) {
        console.error('could not reveal', path, error)
      }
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
        key: 'rename',
        icon: <IconEdit size="1.5rem" />,
        title: translate('contextMenu.rename'),
        disabled: photo === null || current.isDenoising,
        onClick: () => {
          if (photo !== null) requestRename(photo)
        },
      },
      {
        key: 'openfolder',
        icon: <FolderIcon size="1.5rem" />,
        title: translate('folderNav.openFolder'),
        disabled: path === null || current.isDenoising,
        onClick: () => {
          if (path !== null) void openFolder(path)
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
      {
        key: 'labelpicture',
        icon: <TagIcon size="1.5rem" />,
        title: translate('contextMenu.tagPicture'),
        disabled: photo === null || current.isDenoising,
        onClick: () => {
          if (photo !== null) requestTag(photo)
        },
      },
      {
        key: 'showtags',
        icon: <TagSimpleIcon size="1.5rem" />,
        title: translate('contextMenu.showTags'),
        disabled: photo === null,
        items: path === null || (tagsRef.current[path] ?? []).length === 0
          ? [{
              key: 'no-tags',
              title: translate('contextMenu.noTags'),
              disabled: true,
              onClick: () => undefined,
            }]
          : tagsRef.current[path].map((tag, index) => ({
              key: `photo-tag-${index}`,
              title: tag,
              disabled: true,
              onClick: () => undefined,
            })),
      }
    ]
  }, [ratePhoto, requestRename, requestTag, requestTrash])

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
    tags,
    ratePhoto,
    requestTrash,
    requestRename,
    buildContextMenu,
    buildActivePhotoContextMenu,
  }), [ratings, tags, ratePhoto, requestTrash, requestRename, buildContextMenu, buildActivePhotoContextMenu])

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
          : t('confirm.movePhotosToTrashMessage', { count: pendingTrash?.photos.length ?? 0 })}
        confirmLabel={t('confirm.moveToTrash')}
        cancelLabel={t('confirm.cancel')}
        confirmColor="orange"
        loading={sendingToTrash}
      >
        <TrashPerformanceControls />
        {sendingToTrash && trashProgress && <TrashOperationProgress progress={trashProgress} />}
      </ConfirmDialog>
      <Modal
        opened={pendingRename !== null}
        onClose={closeRename}
        title={t('folderNav.renamePhoto')}
        centered
        size="sm"
      >
        <TextInput
          autoFocus
          label={t('folderNav.renameNameLabel')}
          value={renameDraft}
          disabled={renaming}
          rightSection={renameExtension === ''
            ? undefined
            : <Text size="sm" c="dimmed">{renameExtension}</Text>}
          rightSectionPointerEvents="none"
          rightSectionWidth={renameExtension === '' ? undefined : renameExtension.length * 9 + 16}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            setRenameDraft(event.currentTarget.value)
            setRenameError(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              void confirmRename()
            }
          }}
        />
        {renameError !== null && (
          <Text size="xs" c="red" mt={4} role="alert">{renameError}</Text>
        )}
        <Group mt="xl" justify="flex-end">
          <Button variant="default" onClick={closeRename} disabled={renaming}>
            {t('confirm.cancel')}
          </Button>
          <Button
            onClick={() => void confirmRename()}
            loading={renaming}
            disabled={renameDraft.trim() === ''}
          >
            {t('contextMenu.rename')}
          </Button>
        </Group>
      </Modal>
      <Modal
        opened={tagPhoto !== null}
        onClose={() => setTagPhoto(null)}
        title={t('contextMenu.tagPictureTitle')}
        centered
        size="sm"
      >
        <TextInput
          autoFocus
          label={t('contextMenu.tagLabel')}
          placeholder={t('contextMenu.tagPlaceholder')}
          value={tagDraft}
          onChange={(event) => setTagDraft(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              saveTag()
            }
          }}
        />
        <Text size="xs" c="dimmed" mt={4}>{t('contextMenu.tagHint')}</Text>
        {tagSaveError && <Text size="xs" c="red" mt={4} role="alert">{t('contextMenu.tagSaveError')}</Text>}
        <Text size="sm" fw={600} mt="md">{t('contextMenu.assignedTags')}</Text>
        {tagListDraft.length === 0 ? (
          <Text size="sm" c="dimmed" mt={4}>{t('contextMenu.noTags')}</Text>
        ) : (
          <Group gap="xs" mt="xs">
            {tagListDraft.map((tag) => (
              <Group key={tag} gap={4} wrap="nowrap">
                <Badge variant="light">{tag}</Badge>
                <ActionIcon
                  size="xs"
                  variant="subtle"
                  aria-label={t('contextMenu.removeTag', { tag })}
                  onClick={() => setTagListDraft((current) => current.filter((value) => value !== tag))}
                >
                  <IconX size={12} />
                </ActionIcon>
              </Group>
            ))}
          </Group>
        )}
        <Group mt="xl" justify="flex-end">
          <Button variant="default" onClick={() => setTagPhoto(null)}>
            {t('confirm.cancel')}
          </Button>
          <Button onClick={saveTag}>
            {t('contextMenu.saveTag')}
          </Button>
        </Group>
      </Modal>
    </PhotoActionsContext.Provider>
  )
}

export function usePhotoActions(): PhotoActionsValue {
  const value = use(PhotoActionsContext)
  if (value === null) throw new Error('usePhotoActions must be used inside PhotoActionsProvider')
  return value
}
