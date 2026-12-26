import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { dirname, homeDir, join, pictureDir, sep } from '@tauri-apps/api/path'
import { readDir } from '@tauri-apps/plugin-fs'
import { isRawPhotoName, isSupportedPhotoName } from '../components/canvas/rawFormats'
import { logger } from '../logger'
import { isBrowsableDirectory, remapNestedPath } from './explorerPaths'
import { notifyFolderRenamed } from './pathEvents'

const RECENT_KEY = 'cosmiclights.explorerRecent'
const RECENT_LIMIT = 8
const HISTORY_LIMIT = 30

/** One row of the explorer: a directory, a supported photo, or another file. */
export interface ExplorerEntry {
  name: string
  path: string
  isDirectory: boolean
  isPhoto: boolean
  isRaw: boolean
}

/** A clickable segment of the current path. */
export interface ExplorerCrumb {
  label: string
  path: string
}

/** Fixed entry at the top of the folder tree. */
export interface ExplorerRoot {
  key: 'computer' | 'home' | 'images'
  path: string
}

/** USB device details returned by the native filesystem command. */
export interface UsbDeviceInfo {
  bus: number
  address: number
  vendorId: number
  productId: number
  /** Identified as a still-image camera; excludes video-only devices/webcams. */
  isCamera: boolean
  /** Mobile includes phones and tablets; MTP alone only proves media support. */
  kind: 'camera' | 'video' | 'mobile' | 'media' | 'unknown'
  manufacturer: string | null
  product: string | null
  model: string | null
  modelSource: 'usb' | 'ptp' | 'mtp' | 'ios' | 'catalog' | null
}

export type ExplorerLocation = 'home' | 'images' | 'recent'

/** Outcome of renaming a directory: its new path, or the failure key. */
export interface DirectoryRenameResult {
  path: string | null
  errorKey: string | null
}

export interface FileExplorer {
  /** Currently listed directory, or null before the first navigation. */
  path: string | null
  entries: ExplorerEntry[]
  breadcrumbs: ExplorerCrumb[]
  recent: string[]
  loading: boolean
  /** Translation key of the last failure, shown inline by the explorer panel. */
  errorKey: string | null
  canGoBack: boolean
  canGoForward: boolean
  /** Roots offered by the tree (this computer, home, pictures). */
  roots: ExplorerRoot[]
  /** Directories of each expanded node, loaded lazily. */
  treeChildren: Record<string, ExplorerEntry[]>
  expanded: string[]
  treeLoading: string[]
  readDevices: () => Promise<UsbDeviceInfo[]>
  toggleNode: (path: string) => void
  loadChildren: (path: string) => Promise<void>
  openPath: (path: string) => Promise<void>
  openLocation: (location: ExplorerLocation) => Promise<void>
  goBack: () => Promise<void>
  goForward: () => Promise<void>
  goUp: () => Promise<void>
  refresh: () => Promise<void>
  createDirectory: (parentPath: string, name: string) => Promise<string | null>
  /** Renames one directory in place, returning its new path or the failure. */
  renameDirectory: (targetPath: string, name: string) => Promise<DirectoryRenameResult>
  deleteDirectory: (targetPath: string) => Promise<boolean>
}

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string' && isBrowsableDirectory(item))
      : []
  } catch {
    return []
  }
}

/** Remembers a directory without letting duplicates push out other entries. */
function rememberRecent(path: string): string[] {
  const next = [path, ...readRecent().filter((item) => item !== path)].slice(0, RECENT_LIMIT)
  localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  return next
}

/**
 * Builds cumulative paths from a native path. Splitting the string (rather than
 * calling `join`) keeps drive roots such as `C:\` and Unix's `/` intact, so every
 * breadcrumb points back to a path Tauri can open.
 */
async function breadcrumbsOf(path: string): Promise<ExplorerCrumb[]> {
  const separator = sep()
  const clean = path.replace(/[\\/]+$/, '')
  // A bare drive root (`C:\`) loses its separator in `clean`, so restore it here.
  const root = /^[A-Za-z]:$/.test(clean)
    ? `${clean}${separator}`
    : clean.match(/^([A-Za-z]:)?[\\/]/)?.[0]
  const crumbs: ExplorerCrumb[] = []
  let current = ''

  if (root !== undefined) {
    current = root
    crumbs.push({ label: /^[A-Za-z]:/.test(root) ? root : separator, path: root })
  }

  const parts = clean.split(/[\\/]+/).filter(Boolean)
  // On Windows the first segment is the drive letter, already in the root crumb.
  for (let index = /^[A-Za-z]:$/.test(parts[0] ?? '') ? 1 : 0; index < parts.length; index += 1) {
    current = current.endsWith(separator) || current === '' ? current + parts[index] : current + separator + parts[index]
    crumbs.push({ label: parts[index], path: current })
  }
  return crumbs
}

function labelOf(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path
}

function sortEntries(entries: ExplorerEntry[]): ExplorerEntry[] {
  return entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    if (a.isPhoto !== b.isPhoto) return a.isPhoto ? -1 : 1
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  })
}

/**
 * Read-only browser for the local filesystem.
 *
 * Every visited directory is added to both the fs and asset scopes through the
 * same backend command used by the photo library. Nothing is ever written. The
 * folder tree is lazy: a node is listed only the first time it is expanded, so
 * opening the explorer never walks the whole disk.
 */
export function useFileExplorer(enabled = true): FileExplorer {
  const [entries, setEntries] = useState<ExplorerEntry[]>([])
  const [breadcrumbs, setBreadcrumbs] = useState<ExplorerCrumb[]>([])
  const [recent, setRecent] = useState<string[]>(readRecent)
  const [loading, setLoading] = useState(false)
  const [errorKey, setErrorKey] = useState<string | null>(null)
  const [roots, setRoots] = useState<ExplorerRoot[]>([])
  const [treeChildren, setTreeChildren] = useState<Record<string, ExplorerEntry[]>>({})
  const [expanded, setExpanded] = useState<string[]>([])
  const [treeLoading, setTreeLoading] = useState<string[]>([])
  const [navigation, setNavigation] = useState<{ history: string[]; index: number }>({
    history: [],
    index: -1,
  })
  const path = navigation.index >= 0 ? navigation.history[navigation.index] ?? null : null
  // Mirrors for synchronous history updates from callbacks; React state alone
  // would lag when back/forward and a new navigation happen in quick sequence.
  const historyRef = useRef<string[]>([])
  const indexRef = useRef(-1)
  const requestRef = useRef(0)
  const childRequests = useRef<Map<string, Promise<void>>>(new Map())
  const autoExpanded = useRef(false)

  const readDirectory = useCallback(async (directory: string): Promise<ExplorerEntry[]> => {
    // Scope is granted per directory, just like for a folder picked in the
    // native dialog: no permanent broad filesystem access is baked into Tauri.
    await invoke<void>('grant_photo_directory', { path: directory })
    const listed = await readDir(directory)
    const found = await Promise.all(
      listed
        .filter((entry) => !entry.name.startsWith('.'))
        .map(async (entry) => ({
          name: entry.name,
          path: await join(directory, entry.name),
          isDirectory: entry.isDirectory,
          isPhoto: entry.isFile && isSupportedPhotoName(entry.name),
          isRaw: entry.isFile && isRawPhotoName(entry.name),
        })),
    )
    return sortEntries(found.filter((entry) => !entry.isDirectory || isBrowsableDirectory(entry.path)))
  }, [])

  const listDirectory = useCallback(async (directory: string): Promise<void> => {
    if (!isTauri()) {
      setErrorKey('folderNav.desktopOnly')
      return
    }
    if (!isBrowsableDirectory(directory)) {
      setErrorKey('folderNav.pathNotAllowed')
      return
    }
    const request = ++requestRef.current
    setLoading(true)
    setErrorKey(null)
    try {
      const found = await readDirectory(directory)
      const crumbs = await breadcrumbsOf(directory)
      if (request !== requestRef.current) return
      setEntries(found)
      setBreadcrumbs(crumbs)
      setRecent(rememberRecent(directory))
    } catch (error) {
      if (request !== requestRef.current) return
      logger.error(`could not browse ${directory}`, error)
      setEntries([])
      setBreadcrumbs([])
      setErrorKey('folderNav.loadError')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [readDirectory])

  /** Lists the directories of one tree node, once per node. */
  const loadChildren = useCallback((directory: string): Promise<void> => {
    if (!isBrowsableDirectory(directory)) return Promise.resolve()
    const pending = childRequests.current.get(directory)
    if (pending !== undefined) return pending
    const request = (async () => {
      setTreeLoading((current) => [...new Set([...current, directory])])
      try {
        const found = await readDirectory(directory)
        setTreeChildren((current) => ({
          ...current,
          [directory]: found.filter((entry) => entry.isDirectory),
        }))
      } catch (error) {
        logger.error(`could not expand ${directory}`, error)
        setErrorKey('folderNav.loadError')
      } finally {
        setTreeLoading((current) => current.filter((item) => item !== directory))
      }
    })()
    childRequests.current.set(directory, request)
    void request.then(() => childRequests.current.delete(directory))
    return request
  }, [readDirectory])

  useEffect(() => {
    if (!enabled) return
    if (!isTauri()) {
      setErrorKey('folderNav.desktopOnly')
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const home = await homeDir()
        const pictures = await pictureDir()
        const root = (await breadcrumbsOf(home))[0]?.path ?? home
        if (cancelled) return
        // On Unix the "computer" root is `/`: hide it instead of offering a
        // location that cannot be listed safely. Drive roots stay available.
        const candidates: ExplorerRoot[] = [
          { key: 'computer', path: root },
          { key: 'home', path: home },
          { key: 'images', path: pictures },
        ]
        setRoots(candidates.filter((candidate) => isBrowsableDirectory(candidate.path)))
        // Open the home branch once so the tree shows usable content as soon as
        // the panel appears, without walking any deeper than one level.
        if (!autoExpanded.current) {
          autoExpanded.current = true
          setExpanded((current) => [...new Set([...current, home])])
          void loadChildren(home)
        }
      } catch (error) {
        logger.error('could not resolve the explorer roots', error)
        if (!cancelled) setErrorKey('folderNav.loadError')
      }
    })()
    return () => { cancelled = true }
  }, [enabled, loadChildren])

  const toggleNode = useCallback((directory: string): void => {
    const closing = expanded.includes(directory)
    setExpanded((current) => closing ? current.filter((item) => item !== directory) : [...current, directory])
    if (!closing) void loadChildren(directory)
  }, [expanded, loadChildren])

  /** Expands every ancestor of a folder so the tree reveals the current one. */
  const reveal = useCallback(async (directory: string): Promise<void> => {
    const crumbs = await breadcrumbsOf(directory)
    const ancestors = crumbs.slice(0, -1).map((crumb) => crumb.path).filter(isBrowsableDirectory)
    if (ancestors.length === 0) return
    setExpanded((current) => [...new Set([...current, ...ancestors])])
    await Promise.all(ancestors.map((item) => loadChildren(item)))
  }, [loadChildren])

  const commit = useCallback((history: string[], index: number): void => {
    historyRef.current = history
    indexRef.current = index
    setNavigation({ history, index })
  }, [])

  const openPath = useCallback(
    async (directory: string): Promise<void> => {
      if (!isBrowsableDirectory(directory)) {
        setErrorKey('folderNav.pathNotAllowed')
        return
      }
      const trimmed = historyRef.current.slice(0, indexRef.current + 1)
      if (trimmed[trimmed.length - 1] !== directory) trimmed.push(directory)
      const overflow = Math.max(0, trimmed.length - HISTORY_LIMIT)
      const history = trimmed.slice(overflow)
      commit(history, history.length - 1)
      void reveal(directory)
      await listDirectory(directory)
    },
    [commit, listDirectory, reveal],
  )

  const openLocation = useCallback(
    async (location: ExplorerLocation): Promise<void> => {
      if (!isTauri()) {
        setErrorKey('folderNav.desktopOnly')
        return
      }
      try {
        if (location === 'home') await openPath(await homeDir())
        else if (location === 'images') await openPath(await pictureDir())
        else {
          const last = readRecent()[0]
          if (last !== undefined) await openPath(last)
        }
      } catch (error) {
        logger.error(`could not resolve the ${location} location`, error)
        setErrorKey('folderNav.loadError')
      }
    },
    [openPath],
  )

  const goTo = useCallback(
    async (index: number): Promise<void> => {
      const directory = historyRef.current[index]
      if (directory === undefined) return
      commit(historyRef.current, index)
      await listDirectory(directory)
    },
    [commit, listDirectory],
  )

  const goBack = useCallback(async () => { await goTo(indexRef.current - 1) }, [goTo])
  const goForward = useCallback(async () => { await goTo(indexRef.current + 1) }, [goTo])

  const goUp = useCallback(async (): Promise<void> => {
    if (path === null || !isTauri()) return
    try {
      const parent = await dirname(path)
      if (parent === path) return
      await openPath(parent)
    } catch (error) {
      logger.error(`could not resolve the parent of ${path}`, error)
      setErrorKey('folderNav.loadError')
    }
  }, [openPath, path])

  const refresh = useCallback(async (): Promise<void> => {
    if (path !== null) await listDirectory(path)
  }, [listDirectory, path])

  const readDevices = useCallback(async (): Promise<UsbDeviceInfo[]> => {
    if (!isTauri()) {
      setErrorKey('folderNav.desktopOnly')
      return []
    }
    try {
      setErrorKey(null)
      return await invoke<UsbDeviceInfo[]>('list_usb_devices')
    } catch (error) {
      logger.error('could not read USB devices', error)
      setErrorKey('folderNav.loadError')
      return []
    }
  }, [])

  const createDirectory = useCallback(async (parentPath: string, name: string): Promise<string | null> => {
    if (!isTauri() || !isBrowsableDirectory(parentPath)) return null
    const trimmed = name.trim()
    if (trimmed === '') {
      setErrorKey('folderNav.invalidFolderName')
      return null
    }
    try {
      const created = await invoke<string>('create_directory', { parentPath, name: trimmed })
      setTreeChildren((current) => {
        const next = { ...current }
        delete next[parentPath]
        return next
      })
      setExpanded((current) => [...new Set([...current, parentPath])])
      await loadChildren(parentPath)
      if (path === parentPath) await listDirectory(parentPath)
      return created
    } catch (error) {
      logger.error(`could not create directory in ${parentPath}`, error)
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('already exists')) setErrorKey('folderNav.folderAlreadyExists')
      else if (message.includes('Invalid folder name') || message.includes('empty') || message.includes('separators'))
        setErrorKey('folderNav.invalidFolderName')
      else setErrorKey('folderNav.createFolderError')
      return null
    }
  }, [listDirectory, loadChildren, path])

  const renameDirectory = useCallback(async (targetPath: string, name: string): Promise<DirectoryRenameResult> => {
    if (!isTauri()) return { path: null, errorKey: 'folderNav.desktopOnly' }
    if (!isBrowsableDirectory(targetPath)) return { path: null, errorKey: 'folderNav.pathNotAllowed' }
    const trimmed = name.trim()
    if (trimmed === '') {
      setErrorKey('folderNav.invalidFolderName')
      return { path: null, errorKey: 'folderNav.invalidFolderName' }
    }
    setErrorKey(null)
    try {
      const parent = await dirname(targetPath)
      const renamed = await invoke<string>('rename_directory', { path: targetPath, name: trimmed })
      if (renamed === targetPath) return { path: renamed, errorKey: null }

      const remap = (candidate: string) => remapNestedPath(candidate, targetPath, renamed)
      commit(historyRef.current.map(remap), indexRef.current)
      setExpanded((current) => [...new Set(current.map(remap))])
      setRoots((current) => current.map((root) => {
        const mapped = remap(root.path)
        return mapped === root.path ? root : { ...root, path: mapped }
      }))
      setTreeChildren((current) => {
        const next: Record<string, ExplorerEntry[]> = {}
        for (const [key, value] of Object.entries(current)) {
          next[remap(key)] = value.map((entry) => {
            const mapped = remap(entry.path)
            if (mapped === entry.path) return entry
            return {
              ...entry,
              path: mapped,
              name: entry.path === targetPath ? trimmed : entry.name,
            }
          })
        }
        // The parent's listing is reloaded below so the new name is accurate.
        delete next[parent]
        return next
      })
      const remappedRecent = [...new Set(readRecent().map(remap))]
      localStorage.setItem(RECENT_KEY, JSON.stringify(remappedRecent))
      setRecent(remappedRecent)

      await loadChildren(parent)
      if (path !== null) {
        const mappedPath = remap(path)
        if (mappedPath !== path) await listDirectory(mappedPath)
        else if (path === parent) await refresh()
      }
      notifyFolderRenamed({ previousPath: targetPath, nextPath: renamed })
      return { path: renamed, errorKey: null }
    } catch (error) {
      logger.error(`could not rename directory ${targetPath}`, error)
      const message = error instanceof Error ? error.message : String(error)
      const errorKey = message.includes('already exists')
        ? 'folderNav.folderAlreadyExists'
        : message.includes('Invalid folder name') || message.includes('empty') || message.includes('separators')
          ? 'folderNav.invalidFolderName'
          : 'folderNav.renameFolderError'
      setErrorKey(errorKey)
      return { path: null, errorKey }
    }
  }, [commit, listDirectory, loadChildren, path, refresh])

  const deleteDirectory = useCallback(async (targetPath: string): Promise<boolean> => {
    if (!isTauri() || !isBrowsableDirectory(targetPath)) return false
    try {
      const parent = await dirname(targetPath)
      await invoke<void>('delete_directory', { path: targetPath })

      const separator = sep()
      const isInsideTarget = (candidate: string): boolean =>
        candidate === targetPath || candidate.startsWith(targetPath + separator)

      setTreeChildren((current) => {
        const next: Record<string, ExplorerEntry[]> = {}
        for (const [key, value] of Object.entries(current)) {
          if (isInsideTarget(key)) continue
          next[key] = value.filter((entry) => !isInsideTarget(entry.path))
        }
        delete next[parent]
        return next
      })
      setExpanded((current) => current.filter((item) => !isInsideTarget(item)))

      if (path !== null && isInsideTarget(path)) {
        await openPath(parent)
      } else {
        await loadChildren(parent)
        if (path === parent) await refresh()
      }
      return true
    } catch (error) {
      logger.error(`could not delete directory ${targetPath}`, error)
      const message = error instanceof Error ? error.message : String(error)
      if (message.includes('not empty')) setErrorKey('folderNav.folderNotEmpty')
      else setErrorKey('folderNav.deleteFolderError')
      return false
    }
  }, [loadChildren, openPath, path, refresh])

  return useMemo(
    () => ({
      path,
      entries,
      breadcrumbs,
      recent,
      loading,
      errorKey,
      canGoBack: navigation.index > 0,
      canGoForward: navigation.index >= 0 && navigation.index < navigation.history.length - 1,
      roots,
      treeChildren,
      expanded,
      treeLoading,
      readDevices,
      toggleNode,
      loadChildren,
      openPath,
      openLocation,
      goBack,
      goForward,
      goUp,
      refresh,
      createDirectory,
      renameDirectory,
      deleteDirectory,
    }),
    [path, entries, breadcrumbs, recent, loading, errorKey, navigation, roots, treeChildren, expanded, treeLoading, toggleNode, loadChildren, openPath, openLocation, goBack, goForward, goUp, refresh, createDirectory, renameDirectory, deleteDirectory, readDevices],
  )
}

/** Display helper shared by the panel and the path bar. */
export function explorerLabel(path: string): string {
  return labelOf(path)
}
