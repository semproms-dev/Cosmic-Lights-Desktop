import { memo, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ActionIcon, Badge, Button, Collapse, Group, Loader, Scroller, Select, Text, TextInput, Tooltip } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { useTranslation } from 'react-i18next'
import { FolderOpenIcon, ImagesIcon, MagnifyingGlassIcon, MinusIcon, PencilSimpleIcon, PlusIcon, TrashIcon, XIcon } from '@phosphor-icons/react'
import { photoMetadata, photoThumbnail, prioritizeRawPhotoPreviews, type PhotoFile, type PhotoMetadata } from '../../editor/photoLibrary'
import { markFolderPerfOnce } from '../../editor/folderPerf'
import type { PhotoLibrary } from '../../editor/usePhotoLibrary'
import classes from '../styles/PhotoStrip.module.css'
import { useEditorStatus } from '../../editor/editorContext'
import { useContextMenu } from 'mantine-contextmenu'
import { usePhotoActions } from '../../editor/photoActions'
import { formatAperture, formatShutterSpeed } from '../../utils'
import { IconArrowLeft, IconArrowRight, IconRefresh } from '@tabler/icons-react';
import { useHorizontalScrollEdges } from './useHorizontalScrollEdges'

/** Accent-insensitive, case-insensitive key for matching file names. */
const normalize = (value: string): string =>
  value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase()

type SortKey = 'fileName' | 'edited' | 'shutter' | 'aperture' | 'iso' | 'rating' | 'dateModified'
type SortDirection = 'asc' | 'desc'
type SearchBy = 'name' | 'tag'

interface PhotoThumbnailProps {
  index: number
  photo: PhotoFile
  visible: boolean
  active: boolean
  onSelect: (index: number, event: ReactMouseEvent<HTMLButtonElement>) => void
  onRequestTrashSelection: () => void
  selecting: boolean
  multiSelected: boolean
  selectedCount: number
  rating: number | undefined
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
  onRequestTrashSelection,
  selecting,
  multiSelected,
  selectedCount,
  rating,
  edited,
  onLoaded,
  label,
  rawLabel,
}: PhotoThumbnailProps) {
  const [thumbnail, setThumbnail] = useState<string | null>(null)
  const { t } = useTranslation(['common'])
  const { isDenoising } = useEditorStatus()
  const { showContextMenu } = useContextMenu()
  const { buildContextMenu } = usePhotoActions()

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    const thumbnailStartedAt = performance.now()
    void photoThumbnail(photo, visible).then((url) => {
      if (cancelled) return
      markFolderPerfOnce('first-thumbnail-ready', {
        thumbnailMs: Math.round((performance.now() - thumbnailStartedAt) * 10) / 10,
        raw: photo.isRaw,
        index,
        selected: active,
      })
      setThumbnail(url)
      // A failed preview resolves to null: it must not keep the strip's
      // loading indicator alive forever either.
      onLoaded(index)
    })
    return () => {
      cancelled = true
    }
  }, [photo, visible, index, onLoaded])

  const editedLabel = t('folderNav.edited')

  // Same menu the canvas shows for the open photo, with the filmstrip's
  // multi-selection wording when the right-clicked slide is part of one.
  const contextMenuItems = buildContextMenu({
    photo,
    index,
    trash: selecting && multiSelected && selectedCount > 0
      ? {
          label: t('folderNav.moveSelectedToTrash', { count: selectedCount }),
          onRequest: onRequestTrashSelection,
        }
      : undefined,
  })

  return (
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
  )
})

interface PhotoStripProps {
  library: PhotoLibrary
  /** Lets the app suspend the rest of the UI until the visible previews exist. */
  onLoadingChange: (loading: boolean) => void
  position?: 'top' | 'bottom'
}

/** Pixels moved by the Scroller chevrons and by the scrollbar's arrow keys. */
const SCROLL_AMOUNT = 500;
const WINDOWED_PHOTO_THRESHOLD = 100
const INITIAL_PHOTO_WINDOW = 40
const PHOTO_WINDOW_OVERSCAN_PX = 240
const DEFAULT_PHOTO_SLIDE_WIDTH = 104
const FIRST_VISIBLE_PREVIEW_TARGET = 3

const NO_INDICES: ReadonlySet<number> = new Set()

/**
 * Bottom filmstrip for the photos of the currently open directory.
 *
 * Mantine's `Scroller` owns the horizontal scroll (chevrons, trackpad, drag),
 * so there is no carousel engine to keep in sync. The slim track underneath
 * mirrors the native scroll position and can be dragged to seek.
 */
export function PhotoStrip({ library, onLoadingChange, position = 'bottom' }: PhotoStripProps) {
  const { t } = useTranslation(['common'])
  const {
    folderName,
    photos,
    selectedIndex,
    loading,
    folderPath,
    openPath,
    errorKey,
    runAction,
    clearFolder,
    selectPhoto,
  } = library
  const rootRef = useRef<HTMLDivElement>(null)
  // `selectPhoto` is rebuilt whenever the library state changes. Reading it
  // through a ref keeps `showPhoto` stable, so memoized slides do not re-render
  // just because a different photo became active.
  const selectRef = useRef(selectPhoto)
  selectRef.current = selectPhoto
  const clickedPhotoIndexRef = useRef<number | null>(null)
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<SortKey | null>(null)
  const [searchBy, setSearchBy] = useState<SearchBy>('name')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')
  const [selectionMode, setSelectionMode] = useState(false)
  const [allPicturesMode, setAllPicturesMode] = useState(false);
  const [selectedTrashPaths, setSelectedTrashPaths] = useState<Set<string>>(() => new Set())
  const selectionAnchorPath = useRef<string | null>(null)
  // The field reacts immediately; filtering and the scroll reset wait for a
  // pause in typing, so a large folder is not re-filtered (and its observer
  // re-attached) on every keystroke.
  const [debouncedQuery] = useDebouncedValue(query, 700);
  const [visible, setVisible] = useState<Set<number>>(() => new Set())
  const [photoWindow, setPhotoWindow] = useState({ start: 0, end: INITIAL_PHOTO_WINDOW })
  const [slideMetrics, setSlideMetrics] = useState({
    width: DEFAULT_PHOTO_SLIDE_WIDTH,
    gap: 8,
  })
  const [collapsed, setCollapsed] = useState(false)
  const { isDenoising, editedPaths, activePhotoPath, activePhotoEdited } = useEditorStatus()
  const { ratings, tags, requestTrash, requestRename } = usePhotoActions()
  const selectedFile = selectedIndex >= 0 ? photos[selectedIndex] ?? null : null
  const selectedPhoto = selectedFile === null
    ? null
    : { ...selectedFile, rating: ratings[selectedFile.path] }
  const [selectedExif, setSelectedExif] = useState<{
    photo: PhotoFile
    metadata: PhotoMetadata | null
  } | null>(null)

  useEffect(() => {
    if (selectedFile === null) return
    let cancelled = false
    void photoMetadata(selectedFile, true).then((metadata) => {
      if (!cancelled) setSelectedExif({ photo: selectedFile, metadata })
    })
    return () => { cancelled = true }
  }, [selectedFile])

  const selectedMetadata = selectedExif !== null && selectedExif.photo === selectedFile
    ? selectedExif.metadata
    : null

  const scrollToEdge = (edge: 'start' | 'end') => {
    const container = getContainer();
    if(!container) return;

    container.scrollTo({
      left: edge === 'start' ? 0 : Math.max(0, container.scrollWidth - container.clientWidth),
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ? 'auto'
      : 'smooth',
    })
  };

  const goToTop = () => scrollToEdge('start');
  const goToBottom = () => scrollToEdge('end');

  const selectedExposureDetails = [
    selectedMetadata?.iso ? `ISO ${selectedMetadata.iso}` : null,
    selectedMetadata?.aperture ? formatAperture(selectedMetadata.aperture) : null,
    selectedMetadata?.shutter ? formatShutterSpeed(selectedMetadata.shutter) : null,
  ].filter((part): part is string => part !== null)

  useEffect(() => {
    const priorityPaths = new Set<string>()
    for (const index of visible) {
      const photo = photos[index]
      if (photo?.isRaw) priorityPaths.add(photo.path)
    }
    if (selectedPhoto?.isRaw) priorityPaths.add(selectedPhoto.path)
    prioritizeRawPhotoPreviews([...priorityPaths])
  }, [visible, photos, selectedPhoto?.path])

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

  const toggleTrashSelection = useCallback((path: string) => {
    setSelectedTrashPaths((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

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
    const normalizedQuery = normalize(debouncedQuery.trim())
    const needles = normalizedQuery.split(/\s+/).filter(Boolean)
    const result = photos
      .map((photo, index) => ({ photo, index }))
      .filter(({ photo }) => {
        if (needles.length === 0) return true
        if (searchBy === 'tag') return (tags[photo.path] ?? []).some((tag) => needles.some((needle) => normalize(tag).includes(needle)))
        return normalize(photo.name).includes(normalizedQuery)
      })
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
  }, [photos, debouncedQuery, searchBy, tags, sortBy, sortDirection, metadataSort, sortMetadata, editedPaths, activePhotoPath, activePhotoEdited, ratings])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') || isDenoising || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return

      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest('input, textarea, select, [role="slider"], [role="dialog"]'))
      ) {
        return
      }

      const position = matches.findIndex(({ index }) => index === selectedIndex)
      if (position === -1) return

      const nextPosition = event.key === 'ArrowRight' ? position + 1 : position - 1
      const next = matches[nextPosition]

      if (!next) return

      event.preventDefault()
      void selectRef.current(next.index)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [matches, selectedIndex, isDenoising])

  // Selection changes can rebuild `matches` without changing the displayed
  // photo order. Use the ordered paths for effects that reset or observe the
  // strip, so selecting a photo does not reset its scroll position.
  const matchesOrderKey = useMemo(
    () => matches.map(({ photo }) => photo.path).join('\0'),
    [matches],
  )

  const isWindowed = matches.length > WINDOWED_PHOTO_THRESHOLD
  const windowStart = isWindowed ? Math.min(photoWindow.start, matches.length) : 0
  const windowEnd = isWindowed
    ? Math.max(windowStart, Math.min(photoWindow.end, matches.length))
    : matches.length
  const photoWindowRef = useRef({ start: windowStart, end: windowEnd })
  photoWindowRef.current = { start: windowStart, end: windowEnd }
  const slideMetricsRef = useRef(slideMetrics)
  slideMetricsRef.current = slideMetrics
  const renderedMatches = matches.slice(windowStart, windowEnd)
  const leftSpacerWidth = windowStart > 0
    ? Math.max(0, windowStart * (slideMetrics.width + slideMetrics.gap) - slideMetrics.gap)
    : 0
  const rightSpacerWidth = windowEnd < matches.length
    ? Math.max(0, (matches.length - windowEnd) * (slideMetrics.width + slideMetrics.gap) - slideMetrics.gap)
    : 0

  useEffect(() => {
    if (matches.length === 0 || renderedMatches.length === 0) return
    markFolderPerfOnce('photo-strip-mounted', {
      totalPhotos: matches.length,
      mountedPhotos: renderedMatches.length,
    })
  }, [matches.length, renderedMatches.length])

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
    if (matches.length === 0) {
      setPhotoWindow((current) =>
        current.start === 0 && current.end === INITIAL_PHOTO_WINDOW
          ? current
          : { start: 0, end: INITIAL_PHOTO_WINDOW },
      )
      getContainer()?.scrollTo({ left: 0 })
      return
    }
    setPhotoWindow({
      start: 0,
      end: Math.min(matches.length, INITIAL_PHOTO_WINDOW),
    })
    getContainer()?.scrollTo({ left: 0 })
  }, [matchesOrderKey])

  /** Scroller forwards its `ref` to the root; the actual scroller is inside. */
  const getContainer = useCallback((): HTMLElement | null =>
    rootRef.current?.querySelector<HTMLElement>(`.${classes.scrollerContainer}`) ?? null, [])
  const { atStart, atEnd } = useHorizontalScrollEdges(getContainer, matchesOrderKey, !collapsed)

  // Once the debounced search lands, start at the beginning of the new result
  // set instead of wherever the unfiltered strip happened to be scrolled.
  useEffect(() => {
    if (debouncedQuery.trim() === '') return
    getContainer()?.scrollTo({ left: 0, behavior: 'smooth' })
  }, [debouncedQuery])

  const updatePhotoWindow = useCallback((container: HTMLElement): void => {
    if (matches.length <= WINDOWED_PHOTO_THRESHOLD) return
    const firstSlide = container.querySelector<HTMLElement>('[data-photo-index]')
    const content = container.firstElementChild instanceof HTMLElement
      ? container.firstElementChild
      : null
    const width = firstSlide?.getBoundingClientRect().width || slideMetrics.width
    const measuredGap = content === null
      ? Number.NaN
      : Number.parseFloat(getComputedStyle(content).columnGap)
    const gap = Number.isFinite(measuredGap) ? measuredGap : slideMetrics.gap
    setSlideMetrics((current) =>
      current.width === width && current.gap === gap ? current : { width, gap },
    )

    const step = Math.max(1, width + gap)
    const overscan = Math.max(2, Math.ceil(PHOTO_WINDOW_OVERSCAN_PX / step))
    const start = Math.max(0, Math.floor(container.scrollLeft / step) - overscan)
    const end = Math.min(
      matches.length,
      Math.max(start + 1, Math.ceil((container.scrollLeft + container.clientWidth) / step) + overscan),
    )
    setPhotoWindow((current) =>
      current.start === start && current.end === end ? current : { start, end },
    )
  }, [matches.length, slideMetrics.gap, slideMetrics.width])

  // The target of a captured scroll event can be a nested element. Read the
  // actual Mantine viewport so virtualization follows its scrollLeft exactly.
  const onScrollCapture = (): void => {
    const container = getContainer()
    if (container !== null) updatePhotoWindow(container)
  }

  // Re-observes when the filtered slide set changes: React may replace the DOM
  // nodes even when the number of matches stayed the same.
  useEffect(() => {
    const container = getContainer()
    if (container === null) return
    setVisible(new Set())

    // Only thumbnails near the viewport are decoded; the observer fires just
    // when a slide enters or leaves, not on every scroll frame.
    const observer = new IntersectionObserver(
      (entries) => {
        setMeasured(true)
        setVisible((current) => {
          const next = new Set(current)
          let changed = false
          for (const entry of entries) {
            const index = Number((entry.target as HTMLElement).dataset.photoIndex)
            if (Number.isNaN(index)) continue
            if (entry.isIntersecting && !next.has(index)) {
              next.add(index)
              changed = true
            } else if (!entry.isIntersecting && next.delete(index)) {
              changed = true
            }
          }
          return changed ? next : current
        })
      },
      { root: container, rootMargin: '120px' },
    )
    const slides = Array.from(container.querySelectorAll<HTMLElement>('[data-photo-index]'))
    slides.forEach((slide) => {
      observer.observe(slide)
    })
    // Prime the visible set from layout immediately. IntersectionObserver may
    // first report only non-intersecting slides after a virtual-window change;
    // treating that callback as a measured, empty viewport lets the loading
    // gate finish before any on-screen thumbnail is ready.
    const viewport = container.getBoundingClientRect()
    const margin = 120
    const inPreloadRange = slides.filter((slide) => {
      const rect = slide.getBoundingClientRect()
      return rect.right >= viewport.left - margin &&
        rect.left <= viewport.right + margin &&
        rect.bottom >= viewport.top - margin &&
        rect.top <= viewport.bottom + margin
    })
    if (container.clientWidth > 0) {
      setVisible(new Set(inPreloadRange.map((slide) => Number(slide.dataset.photoIndex))))
      setMeasured(true)
    }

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
  }, [matchesOrderKey, collapsed, photoWindow.start, photoWindow.end])

  useEffect(() => {
    if (selectedIndex < 0) return
    const position = matches.findIndex(({ index }) => index === selectedIndex)
    if (position < 0) return
    if (clickedPhotoIndexRef.current === selectedIndex) {
      clickedPhotoIndexRef.current = null
      return
    }

    const container = getContainer()
    if (container === null) return
    const { start: currentWindowStart, end: currentWindowEnd } = photoWindowRef.current

    if (isWindowed && (position < currentWindowStart || position >= currentWindowEnd)) {
      const { width, gap } = slideMetricsRef.current
      const step = Math.max(1, width + gap)
      const start = Math.max(0, position - Math.floor(INITIAL_PHOTO_WINDOW / 2))
      setPhotoWindow({
        start,
        end: Math.min(matches.length, start + INITIAL_PHOTO_WINDOW),
      })
      container.scrollTo({ left: position * step, behavior: 'smooth' })
      return
    }

    const slide = container.querySelector<HTMLElement>(`[data-photo-index="${selectedIndex}"]`)
    if (slide !== null) {
      const containerRect = container.getBoundingClientRect()
      const slideRect = slide.getBoundingClientRect()
      const viewportLeft = containerRect.left + container.clientLeft
      const viewportRight = viewportLeft + container.clientWidth
      const fullyVisible = slideRect.left >= viewportLeft - 1 &&
        slideRect.right <= viewportRight + 1
      if (!fullyVisible) {
        slide.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
      }
    }
  // The refs expose current window geometry without making scroll-driven window
  // changes rerun this effect and pull the strip back to the selected photo.
  }, [selectedIndex, matchesOrderKey, isWindowed])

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
    if (index !== selectedIndex) clickedPhotoIndexRef.current = index
    void showPhoto(index)
  }, [matches, photos, selectedIndex, selectionMode, showPhoto, toggleTrashSelection])

  /** Ask the shared provider to trash the current multi-selection. */
  const requestTrashSelection = useCallback(() => {
    setAllPicturesMode(false);
    const selectedPhotos = photos.filter((photo) => selectedTrashPaths.has(photo.path))
    requestTrash(selectedPhotos, (movedPaths) => {
      setSelectedTrashPaths((current) => {
        const next = new Set(current)
        movedPaths.forEach((path) => next.delete(path))
        return next
      })
      if (movedPaths.length === selectedPhotos.length) {
        setSelectionMode(false)
        setSelectedTrashPaths(new Set())
      }
    })
  }, [photos, requestTrash, selectedTrashPaths])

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
    const selectedPosition = matches.findIndex(({ index }) => index === selectedIndex)
    const selectedMounted = selectedPosition >= windowStart && selectedPosition < windowEnd
    const selectedPending = selectedPosition >= 0 && !readyIndices.has(selectedIndex)
    const otherVisible = [...visible].filter((index) => index !== selectedIndex)
    const requiredOtherPreviews = Math.min(
      FIRST_VISIBLE_PREVIEW_TARGET - (selectedMounted ? 1 : 0),
      otherVisible.length,
    )
    const readyOtherPreviews = otherVisible.filter((index) => readyIndices.has(index)).length
    return Number(selectedPending) + Math.max(0, requiredOtherPreviews - readyOtherPreviews)
  }, [visible, selectedIndex, matches, readyIndices, windowStart, windowEnd])

  const previewsReady = folderPath !== null && primedFolderPath === folderPath
  const loadingPreviews = matches.length > 0 && !previewsReady

  // Only the first visible batch gates the spinner. Slides reached later by
  // scrolling or searching keep their own placeholder while they decode, but
  // never bring the strip-wide loader back.
  useEffect(() => {
    if (folderPath === null || !measured || pendingPreviews !== 0 || previewsReady) return
    markFolderPerfOnce('first-visible-batch-ready', {
      visiblePhotos: visible.size,
      totalPhotos: photos.length,
      mountedPhotos: renderedMatches.length,
      readyVisiblePhotos: [...visible].filter((index) => readyIndices.has(index)).length,
    })
    setPrimedFolderPath(folderPath)
  }, [folderPath, measured, pendingPreviews, previewsReady, visible.size, photos.length, renderedMatches.length, allPicturesMode])

  // Publish the gate so the toolbar and the editor panels can stay out of the
  // user's way until the first visible thumbnails are on screen.
  useEffect(() => {
    onLoadingChange(loadingPreviews)
  }, [loadingPreviews, onLoadingChange])

  useEffect(() => () => onLoadingChange(false), [onLoadingChange])
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async() => {
    if(!folderPath) return;

    try {
      setRefreshing(true);
      folderPath && await openPath(folderPath, true);
    } finally {
      setRefreshing(false);
    }
  }

  const label = t('folderNav.openPhoto')
  const rawLabel = t('folderNav.rawPreview')
  const searchPlaceholder = t('folderNav.searchInputPlaceholder')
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
  return (
    <section id="photo-strip" className={classes.strip} style={{ order: position === 'top' ? 1 : 3 }} aria-label={t('folderNav.stripTitle')}>
      <div className={classes.header}>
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
          <Group gap={'xs'} wrap='nowrap' ml={'auto'}>
            <Tooltip label={t('folderNav.goToTop')}>
              <ActionIcon onClick={goToTop} color='gray' aria-label={t('folderNav.goToTop')} disabled={!matches.length || collapsed || atStart}>
                <IconArrowLeft />
              </ActionIcon>
            </Tooltip>

            <Tooltip label={t('folderNav.goToBottom')}>
              <ActionIcon onClick={goToBottom} color='gray' aria-label={t('folderNav.goToBottom')} disabled={!matches.length || collapsed || atEnd}>
                <IconArrowRight />
              </ActionIcon>
            </Tooltip>
          </Group>
          <Tooltip label={t('folderNav.refreshFolder')}>
            <ActionIcon
              variant='subtle'
              aria-label={t('folderNav.refreshFolder')}
              disabled={!folderPath || isDenoising}
              onClick={async() => {
                void handleRefresh()
              }}
            >
              <IconRefresh className={refreshing ? classes.loading : undefined} size={16}/>
            </ActionIcon>
          </Tooltip>
        </Group>
        <Group gap="xs" wrap="nowrap">
          {selectedTrashPaths.size > 0 && (
            <button
              type="button"
              className={classes.openButton}
              disabled={isDenoising}
              onClick={requestTrashSelection}
            >
              <TrashIcon size={15} aria-hidden="true" />
              {t('folderNav.moveSelectionToTrash', { count: selectedTrashPaths.size })}
            </button>
          )}
          {photos.length > 0 && (
            <Button
              color="gray"
              onClick={() => {
                setAllPicturesMode(!allPicturesMode)
                if (allPicturesMode) {
                  setSelectedTrashPaths(new Set())
                } else {
                  selectionAnchorPath.current = matches[0]?.photo.path ?? null
                  setSelectedTrashPaths(new Set(matches.map(({ photo }) => photo.path)))
                }
              }}
            >
              {allPicturesMode ? t('folderNav.deselectAll') : t('folderNav.selectAll')}
            </Button>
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

      <Collapse expanded={!collapsed} keepMounted keepMountedMode="display-none" transitionDuration={740} transitionTimingFunction="cubic-bezier(0.22, 1, 0.36, 1)">
        <div id="photo-strip-content" className={classes.content}>
          {selectedPhoto !== null && (
            <div className={classes.selectedExif} aria-live="polite">
              <Group gap="xs" wrap="nowrap">
                <Text size="xs" fw={600} className={classes.selectedExifName} truncate>
                  {selectedPhoto.name}
                </Text>
                <Tooltip label={t('folderNav.renamePhoto')} withArrow position="top">
                  <ActionIcon
                    variant="subtle"
                    size="xs"
                    aria-label={t('folderNav.renamePhoto')}
                    disabled={isDenoising}
                    onClick={() => requestRename(selectedPhoto)}
                  >
                    <PencilSimpleIcon size={13} />
                  </ActionIcon>
                </Tooltip>
                {selectedExposureDetails.length > 0 && (
                  <div className={classes.selectedExifValues}>
                    {selectedExposureDetails.map((detail) => (
                      <Badge key={detail} size="sm" variant="light" className={classes.selectedExifBadge}>
                        {detail}
                      </Badge>
                    ))}
                  </div>
                )}
                {selectedPhoto.rating != null && (
                  <Text size="xs" c="orange">{'★'.repeat(selectedPhoto.rating)}</Text>
                )}
              </Group>
            </div>
          )}
          {photos.length > 0 && (
            <Group className={classes.controls}>
              <Select
                className={classes.sortControl}
                size="xs"
                aria-label={t('folderNav.searchBy')}
                data={[
                  { value: 'name', label: t('folderNav.searchByName') },
                  { value: 'tag', label: t('folderNav.searchByTag') },
                ]}
                value={searchBy}
                disabled={isDenoising}
                allowDeselect={false}
                onChange={(value) => { if (value === 'name' || value === 'tag') setSearchBy(value) }}
              />
              <TextInput
                className={classes.searchControl}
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
                className={classes.sortControl}
                size="xs"
                aria-label={t('folderNav.sortBy')}
                placeholder={t('folderNav.sortBy')}
                data={sortData}
                value={sortBy}
                disabled={isDenoising}
                allowDeselect
                onChange={(value) => setSortBy(value as SortKey | null)}
              />
              <Select
                className={classes.sortControl}
                size="xs"
                aria-label={t('folderNav.sortDirection')}
                placeholder={t('folderNav.sortDirection')}
                data={[
                  { value: 'asc', label: t('folderNav.sortAscending') },
                  { value: 'desc', label: t('folderNav.sortDescending') },
                ]}
                value={sortDirection}
                disabled={sortBy === null || isDenoising}
                allowDeselect={false}
                onChange={(value) => {
                  if (value === 'asc' || value === 'desc') setSortDirection(value)
                }}
              />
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
                draggable={false}
                ref={rootRef}
                className={classes.scroller}
                classNames={{
                  container: isWindowed
                    ? `${classes.scrollerContainer} ${classes.scrollerContainerWindowed}`
                    : classes.scrollerContainer,
                  content: classes.scrollerContent,
                }}
                scrollAmount={SCROLL_AMOUNT}
                onScrollCapture={onScrollCapture}
              >
                {leftSpacerWidth > 0 && (
                  <div aria-hidden="true" style={{ flex: `0 0 ${leftSpacerWidth}px` }} />
                )}
                {renderedMatches.map(({ photo, index }) => (
                  <div key={photo.path} className={classes.slide} data-photo-index={index}>
                    <PhotoThumbnail
                      index={index}
                      photo={photo}
                      visible={visible.has(index) || index === selectedIndex}
                      active={index === selectedIndex}
                      onSelect={handlePhotoClick}
                      onRequestTrashSelection={requestTrashSelection}
                      selecting={selectionMode}
                      multiSelected={selectedTrashPaths.has(photo.path)}
                      selectedCount={selectedTrashPaths.size}
                      rating={ratings[photo.path]}
                      edited={isEdited(photo)}
                      onLoaded={handleThumbnailLoaded}
                      label={label}
                      rawLabel={rawLabel}
                    />
                  </div>
                ))}
                {rightSpacerWidth > 0 && (
                  <div aria-hidden="true" style={{ flex: `0 0 ${rightSpacerWidth}px` }} />
                )}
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
      </Collapse>
    </section>
  )
}
