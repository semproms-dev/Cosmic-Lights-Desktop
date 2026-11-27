import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import type { UIEvent as ReactUIEvent } from 'react'
import { ActionIcon, Badge, Group, Loader, Radio, RadioGroup, Scroller, Select, Text, TextInput, Tooltip } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useTranslation } from 'react-i18next'
import { FolderIcon, FolderOpenIcon, ImagesIcon, MagnifyingGlassIcon, MinusIcon, PlusIcon, TrashIcon, XIcon } from '@phosphor-icons/react'
import { photoMetadata, photoThumbnail, type PhotoFile, type PhotoMetadata } from '../../editor/photoLibrary'
import type { PhotoLibrary } from '../../editor/usePhotoLibrary'
import classes from '../styles/PhotoStrip.module.css'
import { useEditor } from '../../editor/editorContext'
import { useContextMenu, type ContextMenuItemOptions } from 'mantine-contextmenu'
import { IconFileExport, IconZoomReset } from '@tabler/icons-react'
import { FaPaste, FaStar } from 'react-icons/fa'
import { formatAperture, formatShutterSpeed } from '../../utils'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { PHOTO_RESTORED_EVENT, PHOTOS_RESTORED_EVENT, type TrashEntry } from '../../editor/trash'

/** Accent-insensitive, case-insensitive key for matching file names. */
const normalize = (value: string): string =>
  value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase()

type SortKey = 'fileName' | 'edited' | 'shutter' | 'aperture' | 'iso' | 'rating' | 'dateModified'
type SortDirection = 'asc' | 'desc'

interface PhotoThumbnailProps {
  index: number
  photo: PhotoFile
  visible: boolean
  active: boolean
  onSelect: (index: number, event: ReactMouseEvent<HTMLButtonElement>) => void
  onCopyAdjustments: (photoPath?: string) => Promise<void>
  onPasteAdjustments: (index: number) => void
  onRatePhoto: (path: string, rating: number | null) => void
  onResetPhoto: (index: number) => void
  onRequestTrash: (photo: PhotoFile) => void
  onRequestTrashSelection: () => void
  selecting: boolean
  multiSelected: boolean
  selectedCount: number
  canPasteAdjustments: boolean
  rating: number | undefined
  /** Exposure fields read from the photo's headers, when present. */
  metadata: PhotoMetadata | null
  /** Whether this photo currently has non-default saved settings. */
  edited: boolean
  /** Notifies the strip that this slide's preview finished (or failed). */
  onLoaded: (index: number) => void
  /** Translated once by the strip, not once per slide. */
  label: string
  rawLabel: string
}

/**
 * Memoized so a scroll — which changes the visible window — re-renders only the
 * slides that actually entered or left it, instead of all 100+.
 */
const PhotoThumbnail = memo(function PhotoThumbnail({
  index,
  photo,
  visible,
  active,
  onSelect,
  onCopyAdjustments,
  onPasteAdjustments,
  onRatePhoto,
  onResetPhoto,
  onRequestTrash,
  onRequestTrashSelection,
  selecting,
  multiSelected,
  selectedCount,
  canPasteAdjustments,
  rating,
  metadata,
  edited,
  onLoaded,
  label,
  rawLabel,
}: PhotoThumbnailProps) {
  const [thumbnail, setThumbnail] = useState<string | null>(null)
  const [exposure, setExposure] = useState<PhotoMetadata | null>(metadata)
  const { t } = useTranslation(['common'])
  const { isDenoising } = useEditor()
  const { showContextMenu } = useContextMenu()

  useEffect(() => {
    if (metadata !== null) setExposure(metadata)
  }, [metadata])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    void photoThumbnail(photo).then((url) => {
      if (cancelled) return
      setThumbnail(url)
      // A failed preview resolves to null: it must not keep the strip's
      // loading indicator alive forever either.
      onLoaded(index)
    })
    void photoMetadata(photo).then((value) => {
      if (!cancelled) setExposure(value)
    })
    return () => {
      cancelled = true
    }
  }, [photo, visible, index, onLoaded])

  const details = [
    exposure?.iso ? `ISO ${exposure.iso}` : null,
    exposure?.aperture ? formatAperture(exposure.aperture) : null,
    exposure?.shutter ? formatShutterSpeed(exposure.shutter) : null,
  ].filter((part): part is string => part !== null)
  const editedLabel = t('folderNav.edited')
  const tooltip = (
    <div className={classes.tooltip}>
      <Text size="xs" fw={600}>{photo.name}</Text>
      {rating !== undefined && (
        <Text size="xs" c="orange" className={classes.tooltipDetail}>
          {'★'.repeat(rating)}
        </Text>
      )}
      {details.length > 0 && (
        <Text size="xs" c="dimmed" className={classes.tooltipDetail}>
          {details.join(' · ')}
        </Text>
      )}
      {edited && (
        <Text size="xs" c="orange" fw={600} className={classes.tooltipDetail}>
          {editedLabel}
        </Text>
      )}
    </div>
  )

  const contextMenuItems: ContextMenuItemOptions[] = [
    {
      key: 'copyadjustements',
      icon: <IconFileExport size="1.5rem" />,
      title: t('contextMenu.copyAdjustments'),
      disabled: isDenoising,
      onClick: () => void onCopyAdjustments(active ? undefined : photo.path),
    },
    {
      key: 'pasteadjustments',
      icon: <FaPaste size="1.5rem" />,
      title: t('contextMenu.pasteAdjustments'),
      disabled: !canPasteAdjustments || isDenoising,
      onClick: () => onPasteAdjustments(index),
    },
    {
      key: 'rating',
      icon: <FaStar size="1.5rem" />,
      title: t('contextMenu.rating'),
      disabled: isDenoising,
      items: [
        ...[1, 2, 3, 4, 5].map((value) => ({
          key: `rating-${value}`,
          title: `${value} ${'★'.repeat(value)}${rating === value ? ' ✓' : ''}`,
          onClick: () => onRatePhoto(photo.path, value),
        })),
        {
          key: 'clear-rating',
          title: t('contextMenu.clearRating'),
          onClick: () => onRatePhoto(photo.path, null),
        },
      ],
    },
    {
      key: 'reset-adjustments',
      icon: <IconZoomReset size="1.5rem" />,
      title: t('contextMenu.resetAdjustments'),
      disabled: !edited || isDenoising,
      onClick: () => onResetPhoto(index),
    },
    {
      key: 'openfolder',
      icon: <FolderIcon />,
      title: 'Open folder',
      disabled: isDenoising,
      onClick: () => {}
    },
    {
      key: 'deletepicture',
      icon: <TrashIcon size="1.5rem" />,
      title: selecting && multiSelected && selectedCount > 0
        ? t('folderNav.moveSelectedToTrash', { count: selectedCount })
        : t('contextMenu.moveToTrash'),
      disabled: isDenoising,
      onClick: () => selecting && multiSelected && selectedCount > 0
        ? onRequestTrashSelection()
        : onRequestTrash(photo),
    }
  ]

  return (
    <Tooltip label={tooltip} withArrow position="top">
      <button
        type="button"
        className={classes.photoButton}
        data-active={active}
        data-edited={edited}
        data-multi-selected={multiSelected}
        aria-current={active || undefined}
        aria-pressed={selecting ? multiSelected : undefined}
        disabled={isDenoising}
        aria-label={`${photo.name} — ${selecting ? t(multiSelected ? 'folderNav.deselectPhoto' : 'folderNav.selectPhoto') : label}${edited ? ` — ${editedLabel}` : ''}${rating !== undefined ? ` — ${t('contextMenu.rating')}: ${rating}` : ''}`}
        onClick={(event) => onSelect(index, event)}
        onContextMenu={showContextMenu(contextMenuItems)}
      >
        {thumbnail !== null ? (
          <img
            className={classes.thumbnail}
            src={thumbnail}
            alt=""
            decoding="async"
            draggable={false}
          />
        ) : (
          <span className={classes.placeholder} aria-hidden="true">
            <ImagesIcon size={24} />
            {photo.isRaw && <small>{rawLabel}</small>}
          </span>
        )}
      </button>
    </Tooltip>
  )
})

interface PhotoStripProps {
  library: PhotoLibrary
  /** Lets the app suspend the rest of the UI until the visible previews exist. */
  onLoadingChange: (loading: boolean) => void
}

/** Pixels moved by the Scroller chevrons and by the scrollbar's arrow keys. */
const SCROLL_AMOUNT = 500;

const NO_INDICES: ReadonlySet<number> = new Set()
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

/**
 * Bottom filmstrip for the photos of the currently open directory.
 *
 * Mantine's `Scroller` owns the horizontal scroll (chevrons, trackpad, drag),
 * so there is no carousel engine to keep in sync. The slim track underneath
 * mirrors the native scroll position and can be dragged to seek.
 */
export function PhotoStrip({ library, onLoadingChange }: PhotoStripProps) {
  const { t } = useTranslation(['common'])
  const {
    folderName,
    photos,
    selectedIndex,
    loading,
    folderPath,
    errorKey,
    runAction,
    clearFolder,
    selectPhoto,
    movePhotosToTrash,
  } = library
  const rootRef = useRef<HTMLDivElement>(null)
  // `selectPhoto` is rebuilt whenever the library state changes. Reading it
  // through a ref keeps `showPhoto` stable, so memoized slides do not re-render
  // just because a different photo became active.
  const selectRef = useRef(selectPhoto)
  selectRef.current = selectPhoto
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortKey | null>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [ratings, setRatings] = useState<Record<string, number>>(readStoredRatings)
  const [pendingTrashPhotos, setPendingTrashPhotos] = useState<PhotoFile[] | null>(null)
  const [selectionMode, setSelectionMode] = useState(false)
  const [selectedTrashPaths, setSelectedTrashPaths] = useState<Set<string>>(() => new Set())
  const selectionAnchorPath = useRef<string | null>(null)
  const [sendingToTrash, setSendingToTrash] = useState(false)
  // The field reacts immediately; filtering and the scroll reset wait for a
  // pause in typing, so a large folder is not re-filtered (and its observer
  // re-attached) on every keystroke.
  const [debouncedQuery] = useDebouncedValue(query, 700);
  const [visible, setVisible] = useState<Set<number>>(() => new Set())
  const [, setScroll] = useState({ progress: 0, span: 1 })
  const [collapsed, setCollapsed] = useState(false)
  const {
    isDenoising,
    copyAdjustments,
    pasteAdjustments,
    hasCopiedAdjustments,
    editedPaths,
    activePhotoPath,
    activePhotoEdited,
    openResetDialog,
  } = useEditor()
  const selectedIndexRef = useRef(selectedIndex)
  selectedIndexRef.current = selectedIndex
  const activePhotoPathRef = useRef(activePhotoPath)
  activePhotoPathRef.current = activePhotoPath

  // Previews are reported per slide, but the spinner is strip-wide: it waits
  // only for the slides in the visible window (plus the open photo), never for
  // the whole folder. Results are tagged with their folder so indices from a
  // previous directory cannot be mistaken for ready ones.
  const [ready, setReady] = useState<{ folderPath: string | null; indices: Set<number> }>({
    folderPath: null,
    indices: new Set(),
  })
  const [measured, setMeasured] = useState(false)
  const [primedFolderPath, setPrimedFolderPath] = useState<string | null>(null)
  const folderPathRef = useRef(folderPath)
  folderPathRef.current = folderPath
  const readyIndices = ready.folderPath === folderPath ? ready.indices : NO_INDICES

  // Exposure sorts need every photo's headers, not just the visible ones. Load
  // them only when such a sort is chosen; the library caches each result.
  const [sortMetadata, setSortMetadata] = useState<Record<string, PhotoMetadata | null>>({})
  const metadataSort = sortBy === 'shutter' || sortBy === 'aperture' || sortBy === 'iso'

  const ratePhoto = useCallback((path: string, rating: number | null) => {
    setRatings((current) => {
      const next = { ...current }
      if (rating === null) delete next[path]
      else next[path] = rating
      return next
    })
  }, [])

  const toggleTrashSelection = useCallback((path: string) => {
    setSelectedTrashPaths((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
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
    if (pendingTrashPhotos === null || sendingToTrash) return
    setSendingToTrash(true)
    try {
      const movedPaths = await movePhotosToTrash(
        pendingTrashPhotos.map((photo) => photo.path),
        Object.fromEntries(pendingTrashPhotos.map((photo) => [photo.path, ratings[photo.path] ?? null])),
      )
      for (const path of movedPaths) ratePhoto(path, null)
      setSelectedTrashPaths((current) => {
        const next = new Set(current)
        movedPaths.forEach((path) => next.delete(path))
        return next
      })
      if (movedPaths.length === pendingTrashPhotos.length) {
        setSelectionMode(false)
        setSelectedTrashPaths(new Set())
      }
      setPendingTrashPhotos(null)
    } catch {
      // The library exposes the translated failure in its inline error area.
      setPendingTrashPhotos(null)
    } finally {
      setSendingToTrash(false)
    }
  }, [movePhotosToTrash, pendingTrashPhotos, ratePhoto, ratings, sendingToTrash])

  const closeTrashConfirmation = useCallback(() => {
    if (!sendingToTrash) setPendingTrashPhotos(null)
  }, [sendingToTrash])

  useEffect(() => {
    if (!metadataSort) return
    let cancelled = false
    void Promise.all(
      photos.map(async (photo) => [photo.path, await photoMetadata(photo)] as const),
    ).then((entries) => {
      if (!cancelled) setSortMetadata(Object.fromEntries(entries))
    })
    return () => { cancelled = true }
  }, [photos, metadataSort])

  /** The open photo uses the live state; the rest use their sidecar mirror. */
  const isEdited = (photo: PhotoFile): boolean =>
    photo.path === activePhotoPath ? activePhotoEdited : editedPaths.has(photo.path)

  // Keep the index from `photos`: `selectPhoto` indexes that original array,
  // so sorting/filtering only changes the display order, never the open target.
  const matches = useMemo(() => {
    const needle = normalize(debouncedQuery.trim())
    const result = photos
      .map((photo, index) => ({ photo, index }))
      .filter(({ photo }) => needle === '' || normalize(photo.name).includes(needle))
    const byName = (a: PhotoFile, b: PhotoFile): number =>
      a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
    const direction = sortDirection === 'asc' ? 1 : -1

    if (sortBy === 'edited') {
      result.sort((a, b) => (Number(isEdited(a.photo)) - Number(isEdited(b.photo))) * direction || byName(a.photo, b.photo))
    } else if (sortBy === 'rating') {
      result.sort((a, b) => ((ratings[a.photo.path] ?? 0) - (ratings[b.photo.path] ?? 0)) * direction || byName(a.photo, b.photo))
    } else if (metadataSort) {
      const field = sortBy
      const valueOf = (photo: PhotoFile): number => {
        const value = sortMetadata[photo.path]
        if (value === null || value === undefined) return 0
        return field === 'shutter' ? value.shutter : field === 'aperture' ? value.aperture : value.iso
      }
      result.sort((a, b) => {
        const av = valueOf(a.photo)
        const bv = valueOf(b.photo)
        if (av === 0 || bv === 0) return av === bv ? byName(a.photo, b.photo) : av === 0 ? 1 : -1
        // Faster shutter first; wider aperture and higher ISO first.
        return (av - bv) * direction
      })
    } else {
      result.sort((a, b) => byName(a.photo, b.photo) * direction)
    }
    return result
  }, [photos, debouncedQuery, sortBy, sortDirection, metadataSort, sortMetadata, editedPaths, activePhotoPath, activePhotoEdited, ratings])

  // A different folder starts without a filter, and its slides must be
  // measured again: the old indices no longer refer to the same photos.
  useEffect(() => {
    setQuery('')
    setSelectionMode(false)
    setSelectedTrashPaths(new Set())
    selectionAnchorPath.current = null
    setSortMetadata({})
    setVisible(new Set())
    setMeasured(false)
    setPrimedFolderPath(null)
  }, [folderPath])

  // Filtering replaces the slides. Indices that dropped out would linger in
  // `visible` forever, since the observer no longer reports those nodes.
  useEffect(() => {
    setVisible(new Set())
    setMeasured(false)
  }, [matches])

  /** Scroller forwards its `ref` to the root; the actual scroller is inside. */
  const getContainer = (): HTMLElement | null =>
    rootRef.current?.querySelector<HTMLElement>(`.${classes.scrollerContainer}`) ?? null

  // Once the debounced search lands, start at the beginning of the new result
  // set instead of wherever the unfiltered strip happened to be scrolled.
  useEffect(() => {
    if (debouncedQuery.trim() === '') return
    getContainer()?.scrollTo({ left: 0, behavior: 'smooth' })
  }, [debouncedQuery])

  const refreshScroll = useCallback((container: HTMLElement): void => {
    const max = container.scrollWidth - container.clientWidth
    const progress = max > 0 ? container.scrollLeft / max : 0
    const span = container.scrollWidth > 0
      ? Math.min(1, container.clientWidth / container.scrollWidth)
      : 1
    setScroll({ progress, span })
  }, [])

  // Scroll fires on every animation frame. Only two numbers in the strip
  // change, so the memoized slides keep their props and are not re-rendered.
  const onScrollCapture = (event: ReactUIEvent<HTMLDivElement>): void => {
    if (event.target instanceof HTMLElement) refreshScroll(event.target)
  }

  // Re-observes when the filtered slide set changes: React may replace the DOM
  // nodes even when the number of matches stayed the same.
  useEffect(() => {
    const container = getContainer()
    if (container === null) return
    refreshScroll(container)

    // Only thumbnails near the viewport are decoded; the observer fires just
    // when a slide enters or leaves, not on every scroll frame.
    const observer = new IntersectionObserver(
      (entries) => {
        setMeasured(true)
        setVisible((current) => {
          const next = new Set(current)
          for (const entry of entries) {
            const index = Number((entry.target as HTMLElement).dataset.photoIndex)
            if (Number.isNaN(index)) continue
            if (entry.isIntersecting) next.add(index)
            else next.delete(index)
          }
          return next
        })
      },
      { root: container, rootMargin: '120px' },
    )
    container.querySelectorAll<HTMLElement>('[data-photo-index]').forEach((slide) => {
      observer.observe(slide)
    })

    // A plain mouse wheel does not scroll horizontally on its own; translate
    // its vertical delta so the strip behaves like the old carousel did.
    const onWheel = (event: WheelEvent) => {
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      event.preventDefault()
      container.scrollLeft += event.deltaY
    }
    container.addEventListener('wheel', onWheel, { passive: false })

    return () => {
      observer.disconnect()
      container.removeEventListener('wheel', onWheel)
    }
  }, [matches, refreshScroll, collapsed])

  useEffect(() => {
    const container = getContainer()
    const slide = container?.querySelector<HTMLElement>(`[data-photo-index="${selectedIndex}"]`)
    slide?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  }, [selectedIndex])

  /**
   * Only clicking a thumbnail opens a photo. Scrolling or dragging just moves
   * the strip; the editor stays on the current photo until one is chosen.
   */
  const showPhoto = useCallback(async (index: number) => {
    await selectRef.current(index)
  }, [])

  const handlePhotoClick = useCallback((index: number, event: ReactMouseEvent<HTMLButtonElement>) => {
    const photo = photos[index]
    if (photo === undefined) return

    if (event.shiftKey) {
      const anchor = selectionAnchorPath.current ?? photos[selectedIndex]?.path ?? photo.path
      selectionAnchorPath.current = anchor
      setSelectionMode(true)
      const visiblePaths = matches.map(({ photo: visiblePhoto }) => visiblePhoto.path)
      const anchorIndex = visiblePaths.indexOf(anchor)
      const targetIndex = visiblePaths.indexOf(photo.path)
      const from = anchorIndex < 0 ? targetIndex : Math.min(anchorIndex, targetIndex)
      const to = Math.max(from, targetIndex)
      const range = visiblePaths.slice(from, to + 1)
      setSelectedTrashPaths((current) => {
        const next = event.ctrlKey || event.metaKey ? new Set(current) : new Set<string>()
        range.forEach((path) => next.add(path))
        return next
      })
      return
    }

    if (event.ctrlKey || event.metaKey || selectionMode) {
      selectionAnchorPath.current = photo.path
      setSelectionMode(true)
      toggleTrashSelection(photo.path)
      return
    }

    selectionAnchorPath.current = photo.path
    void showPhoto(index)
  }, [matches, photos, selectedIndex, selectionMode, showPhoto, toggleTrashSelection])

  const resetPhoto = useCallback(async (index: number) => {
    await showPhoto(index)
    if (activePhotoPathRef.current === photos[index]?.path) openResetDialog()
  }, [openResetDialog, photos, showPhoto])


  // Paste onto the right-clicked photo: open it first so the copied settings
  // land on that image, never on whichever one happened to be active.
  const pasteToPhoto = useCallback(async (index: number) => {
    if (index !== selectedIndexRef.current) await selectRef.current(index)
    pasteAdjustments()
  }, [pasteAdjustments])

  // Stable so memoized slides are not re-rendered when a sibling's preview
  // finishes; `folderPathRef` supplies the current folder without a dependency.
  const handleThumbnailLoaded = useCallback((index: number) => {
    setReady((current) => {
      const path = folderPathRef.current
      const indices = current.folderPath === path ? current.indices : new Set<number>()
      if (indices.has(index)) return current
      const next = new Set(indices)
      next.add(index)
      return { folderPath: path, indices: next }
    })
  }, [])

  const pendingPreviews = useMemo(() => {
    const wanted = new Set(visible)
    // A filtered-out photo has no slide to report its thumbnail as ready.
    if (selectedIndex >= 0 && matches.some(({ index }) => index === selectedIndex)) {
      wanted.add(selectedIndex)
    }
    let count = 0
    for (const index of wanted) if (!readyIndices.has(index)) count += 1
    return count
  }, [visible, selectedIndex, matches, readyIndices])

  const previewsReady = folderPath !== null && primedFolderPath === folderPath
  const loadingPreviews = matches.length > 0 && !previewsReady

  // Only the first visible batch gates the spinner. Slides reached later by
  // scrolling or searching keep their own placeholder while they decode, but
  // never bring the strip-wide loader back.
  useEffect(() => {
    if (folderPath === null || !measured || pendingPreviews !== 0 || previewsReady) return
    setPrimedFolderPath(folderPath)
  }, [folderPath, measured, pendingPreviews, previewsReady])

  // Publish the gate so the toolbar and the editor panels can stay out of the
  // user's way until the first visible thumbnails are on screen.
  useEffect(() => {
    onLoadingChange(loadingPreviews)
  }, [loadingPreviews, onLoadingChange])

  useEffect(() => () => onLoadingChange(false), [onLoadingChange])

  const label = t('folderNav.openPhoto')
  const rawLabel = t('folderNav.rawPreview')
  const searchPlaceholder = t('folderNav.searchPhotos')
  const sortData = [
    { value: 'fileName', label: t('folderNav.sortFileName') },
    { value: 'edited', label: t('folderNav.sortEdited') },
    { value: 'shutter', label: t('folderNav.sortShutter') },
    { value: 'aperture', label: t('folderNav.sortAperture') },
    { value: 'iso', label: t('folderNav.sortIso') },
    { value: 'rating', label: t('folderNav.sortRating') },
    { value: 'dateModified', label: t('folderNav.sortDateModified'), disabled: true },
  ]
  // Size the field to its localized placeholder (one extra character for the
  // magnifier's room) instead of letting TextInput stretch across the strip.
  const searchWidth = `${searchPlaceholder.length + 1}ch`
  //const trackWidth = Math.round(scroll.span * 100)
  /*const trackLeft = Math.round(
    Math.min(1, Math.max(0, scroll.progress)) * (1 - scroll.span) * 100,
  )*/

  return (
    <section id="photo-strip" className={classes.strip} aria-label={t('folderNav.stripTitle')}>
      <div className={classes.header}>
        <Group gap="xs" wrap="nowrap">
          <FolderOpenIcon size={16} aria-hidden="true" />
          <Text size="sm" fw={600} className={classes.folderLabel} truncate>
            {folderName ?? t('folderNav.library')}
          </Text>
          {photos.length > 0 && (
            <Badge size="sm" variant="subtle">
              {debouncedQuery.trim() === ''
                ? t('folderNav.photosCount', { count: photos.length })
                : `${matches.length} / ${photos.length}`}
            </Badge>
          )}
        </Group>
        <Group gap="xs" wrap="nowrap">
          <button
            type="button"
            className={classes.openButton}
            disabled={isDenoising}
            onClick={() => void runAction('choose-folder')}
          >
            <FolderOpenIcon size={15} aria-hidden="true" />
            {t('folderNav.openFolder')}
          </button>
          {photos.length > 0 && (
            <button
              type="button"
              className={classes.openButton}
              disabled={isDenoising || sendingToTrash}
              aria-pressed={selectionMode}
              onClick={() => {
                if (selectionMode) setSelectedTrashPaths(new Set())
                if (selectionMode) selectionAnchorPath.current = null
                setSelectionMode((current) => !current)
              }}
            >
              {selectionMode ? t('folderNav.cancelSelection') : t('folderNav.selectPhotos')}
            </button>
          )}
          {selectionMode && selectedTrashPaths.size > 0 && (
            <button
              type="button"
              className={classes.openButton}
              disabled={isDenoising || sendingToTrash}
              onClick={() => setPendingTrashPhotos(photos.filter((photo) => selectedTrashPaths.has(photo.path)))}
            >
              <TrashIcon size={15} aria-hidden="true" />
              {t('folderNav.moveSelectionToTrash', { count: selectedTrashPaths.size })}
            </button>
          )}
          <Tooltip
            label={collapsed ? t('folderNav.expandStrip') : t('folderNav.collapseStrip')}
            withArrow
            position="top"
          >
            <ActionIcon
              variant="subtle"
              size="sm"
              aria-label={collapsed ? t('folderNav.expandStrip') : t('folderNav.collapseStrip')}
              aria-expanded={!collapsed}
              aria-controls="photo-strip-content"
              onClick={() => setCollapsed(current => !current)}
            >
              {collapsed ? <PlusIcon size={15} /> : <MinusIcon size={15} />}
            </ActionIcon>
          </Tooltip>
          {folderName !== null && (
            <Tooltip label={t('folderNav.closeFolder')} withArrow position="top">
              <ActionIcon
                variant="subtle"
                size="sm"
                aria-label={t('folderNav.closeFolder')}
                onClick={clearFolder}
              >
                <XIcon size={15} />
              </ActionIcon>
            </Tooltip>
          )}
        </Group>
      </div>

      {!collapsed && (
        <div id="photo-strip-content" className={classes.content}>
          {photos.length > 0 && (
            <Group>
              <TextInput
                size="xs"
                w={searchWidth}
                maw="100%"
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                leftSection={<MagnifyingGlassIcon size={15} />}
                disabled={isDenoising}
                value={query}
                rightSection={
                  query === '' ? null : (
                    <ActionIcon
                      variant="subtle"
                      size="xs"
                      aria-label={t('folderNav.clearSearch')}
                      onClick={() => setQuery('')}
                    >
                      <XIcon size={12} />
                    </ActionIcon>
                  )
                }
                rightSectionPointerEvents="all"
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              <Select
                size="xs"
                aria-label={t('folderNav.sortBy')}
                placeholder={t('folderNav.sortBy')}
                data={sortData}
                value={sortBy}
                disabled={isDenoising}
                allowDeselect
                onChange={(value) => setSortBy(value as SortKey | null)}
              />
              <RadioGroup
                name="photo-sort-direction"
                value={sortDirection}
                onChange={(value) => setSortDirection(value as SortDirection)}
                aria-label={t('folderNav.sortDirection')}
                size="xs"
                disabled={sortBy === null || isDenoising}
              >
                <Group gap="xs" wrap="nowrap">
                  <Radio variant='light' value="asc" label={t('folderNav.sortAscending')} />
                  <Radio variant='light' value="desc" label={t('folderNav.sortDescending')} />
                </Group>
              </RadioGroup>
            </Group>
          )}

          {errorKey !== null && (
            <Text c="red" size="xs" role="alert" className={classes.error}>
              {t(errorKey)}
            </Text>
          )}

          {photos.length === 0 ? (
            <div className={classes.empty}>
              <ImagesIcon size={22} aria-hidden="true" />
              <Text size="sm" c="dimmed">
                {loading
                  ? t('folderNav.loading')
                  : t(folderName !== null ? 'folderNav.noPhotos' : 'folderNav.stripHint')}
              </Text>
            </div>
          ) : matches.length === 0 ? (
            <div className={classes.empty}>
              <MagnifyingGlassIcon size={22} aria-hidden="true" />
              <Text size="sm" c="dimmed">{t('folderNav.noSearchResults')}</Text>
              <button
                type="button"
                className={classes.openButton}
                onClick={() => setQuery('')}
              >
                {t('folderNav.clearSearch')}
              </button>
            </div>
          ) : (
            <div className={classes.scrollerWrap}>
              <Scroller
                ref={rootRef}
                className={classes.scroller}
                classNames={{ container: classes.scrollerContainer, content: classes.scrollerContent }}
                scrollAmount={SCROLL_AMOUNT}
                onScrollCapture={onScrollCapture}
              >
                {matches.map(({ photo, index }) => (
                  <div key={photo.path} className={classes.slide} data-photo-index={index}>
                    <PhotoThumbnail
                      index={index}
                      photo={photo}
                      visible={visible.has(index) || index === selectedIndex}
                      active={index === selectedIndex}
                      onSelect={handlePhotoClick}
                      onCopyAdjustments={copyAdjustments}
                      onPasteAdjustments={pasteToPhoto}
                      onRatePhoto={ratePhoto}
                      onResetPhoto={resetPhoto}
                      onRequestTrash={(photo) => setPendingTrashPhotos([photo])}
                      onRequestTrashSelection={() => setPendingTrashPhotos(photos.filter((selectedPhoto) => selectedTrashPaths.has(selectedPhoto.path)))}
                      selecting={selectionMode}
                      multiSelected={selectedTrashPaths.has(photo.path)}
                      selectedCount={selectedTrashPaths.size}
                      canPasteAdjustments={hasCopiedAdjustments}
                      rating={ratings[photo.path]}
                      metadata={sortMetadata[photo.path] ?? null}
                      edited={isEdited(photo)}
                      onLoaded={handleThumbnailLoaded}
                      label={label}
                      rawLabel={rawLabel}
                    />
                  </div>
                ))}
              </Scroller>
              {loadingPreviews && (
                <div
                  className={classes.preloader}
                  role="status"
                  aria-label={t('folderNav.loadingPreviews')}
                >
                  <Loader size="sm" />
                  <Text size="xs" c="dimmed">{t('folderNav.loadingPreviews')}</Text>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      <ConfirmDialog
        opened={pendingTrashPhotos !== null}
        onClose={closeTrashConfirmation}
        onConfirm={confirmMoveToTrash}
        title={t(pendingTrashPhotos?.length === 1 ? 'confirm.movePhotoToTrashTitle' : 'confirm.movePhotosToTrashTitle')}
        message={pendingTrashPhotos?.length === 1
          ? t('confirm.movePhotoToTrashMessage', { name: pendingTrashPhotos[0].name })
          : t('confirm.movePhotosToTrashMessage', { count: pendingTrashPhotos?.length ?? 0 })}
        confirmLabel={t('confirm.moveToTrash')}
        cancelLabel={t('confirm.cancel')}
        confirmColor="orange"
        loading={sendingToTrash}
      />
    </section>
  )
}
