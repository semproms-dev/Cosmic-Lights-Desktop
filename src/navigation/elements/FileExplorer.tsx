import { useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ActionIcon, Badge, Button, Group, Loader, Modal, Text, TextInput, Tooltip } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import {
  ArrowsClockwiseIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  ClockCounterClockwiseIcon,
  FolderOpenIcon,
  FolderPlusIcon,
  FolderSimpleIcon,
  HardDrivesIcon,
  HouseIcon,
  ImageSquareIcon,
  MagnifyingGlassIcon,
  PencilSimpleIcon,
  TrashIcon,
  XIcon,
} from '@phosphor-icons/react'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import type {
  ExplorerEntry,
  ExplorerRoot,
  FileExplorer as FileExplorerState,
} from '../../editor/useFileExplorer'
import { explorerLabel } from '../../editor/useFileExplorer'
import { usePreferences } from '../../preferences/PreferencesProvider'
import classes from '../styles/FileExplorer.module.css'
import photoStripClasses from '../styles/PhotoStrip.module.css'
import { ContextMenuItemOptions, useContextMenu } from 'mantine-contextmenu'
import { IconFolder } from '@tabler/icons-react'

interface FileExplorerProps {
  explorer: FileExplorerState
  /** Opens a folder (and its photos) in the editor. */
  onSelectFolder: (path: string) => void
  /** Keeps the native folder dialog available as an alternative. */
  onOpenFolder: () => void
  onClose: () => void
  disabled?: boolean
}

interface TreeItem {
  path: string
  label: string
  icon: ReactNode
  rootKey?: ExplorerRoot['key']
}

const normalize = (value: string): string =>
  value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase()

/** A node matches directly or through any of the directories already loaded below it. */
function subtreeMatches(
  entry: ExplorerEntry,
  needle: string,
  children: Record<string, ExplorerEntry[]>,
): boolean {
  if (normalize(entry.name).includes(needle)) return true
  return (children[entry.path] ?? []).some((child) => subtreeMatches(child, needle, children))
}

interface TreeBranchProps {
  item: TreeItem
  depth: number
  needle: string
  explorer: FileExplorerState
  disabled: boolean
  mutating: boolean
  onSelect: (path: string) => void
  onCreate: (path: string) => void
  onRename: (target: { path: string; name: string }) => void
  onDelete: (path: string) => void
}

/** One folder row; its children are only rendered once the row is expanded. */
function TreeBranch({ item, depth, needle, explorer, disabled, mutating, onSelect, onCreate, onRename, onDelete }: TreeBranchProps) {
  const { t } = useTranslation(['common'])
  const children = (explorer.treeChildren[item.path] ?? []).filter((entry) => entry.isDirectory)
  const selfMatches = needle === '' || normalize(item.label).includes(needle)
  const matchingChildren = needle === ''
    ? children
    : children.filter((entry) => subtreeMatches(entry, needle, explorer.treeChildren))
  if (!selfMatches && matchingChildren.length === 0) return null

  const loading = explorer.treeLoading.includes(item.path)
  // While searching, matching branches stay open so the hits are visible; the
  // caret is hidden in that mode to avoid fighting the filter.
  const open = needle === '' ? explorer.expanded.includes(item.path) : true
  const indentation = { paddingInlineStart: `${depth * 14 + 2}px` }
  const { showContextMenu } = useContextMenu();
  const contextMenuItems : ContextMenuItemOptions[] = [
    {key: 'createfolder', title: t('folderNav.createFolder'), icon: <IconFolder size={14}/>, onClick: () => {onCreate(item.path)}},
    // The roots (home, pictures, drive) are fixed entry points, not ordinary
    // folders: renaming them would leave the tree pointing at stale paths.
    ...(item.rootKey === undefined
      ? [{
          key: 'renamefolder',
          title: t('folderNav.renameFolder'),
          icon: <PencilSimpleIcon size={14} />,
          onClick: () => onRename({ path: item.path, name: item.label }),
        }]
      : []),
    {key: 'removefolder', title: t('folderNav.deleteFolder'), icon: <TrashIcon size={14}/>, onClick: () => {onDelete(item.path)}}
  ]

  return (
    <>
      <div className={classes.treeRow} style={indentation}>
        {needle === '' ? (
          <button
            type="button"
            className={classes.caret}
            aria-label={open ? t('folderNav.collapseFolder') : t('folderNav.expandFolder')}
            aria-expanded={open}
            disabled={disabled}
            onClick={() => explorer.toggleNode(item.path)}
          >
            {loading ? <Loader size={12} /> : open ? <CaretDownIcon size={12} /> : <CaretRightIcon size={12} />}
          </button>
        ) : (
          <span className={classes.caretSpacer} aria-hidden="true" />
        )}
        <button
          type="button"
          className={classes.nodeLabel}
          data-selected={explorer.path === item.path || undefined}
          title={item.path}
          disabled={disabled}
          onClick={() => onSelect(item.path)}
          onContextMenu={showContextMenu(contextMenuItems)}
        >
          {item.icon}
          <span className={classes.nodeName}>{item.label}</span>
        </button>
      </div>
      {open && matchingChildren.map((entry) => (
        <TreeBranch
          key={entry.path}
          item={{
            path: entry.path,
            label: entry.name,
            icon: <FolderSimpleIcon size={15} aria-hidden="true" />,
          }}
          depth={depth + 1}
          needle={needle}
          explorer={explorer}
          disabled={disabled}
          mutating={mutating}
          onSelect={onSelect}
          onCreate={onCreate}
          onRename={onRename}
          onDelete={onDelete}
        />
      ))}
    </>
  )
}

/**
 * A lazy tree of system directories on one side
 * of the editor. Selecting a folder loads its photos into the filmstrip; no
 * file on disk is ever modified.
 */
export function FileExplorer({ explorer, onSelectFolder, onOpenFolder, onClose, disabled = false }: FileExplorerProps) {
  const { t } = useTranslation(['common'])
  const { preferences, setExplorerPosition } = usePreferences()
  const [query, setQuery] = useState('')
  const [createTarget, setCreateTarget] = useState<string | null>(null)
  const [folderName, setFolderName] = useState('')
  const [renameTarget, setRenameTarget] = useState<{ path: string; name: string } | null>(null)
  const [renameName, setRenameName] = useState('')
  const [renameError, setRenameError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null)
  const [mutating, setMutating] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const blocked = disabled || explorer.loading
  const needle = normalize(query.trim())

  const openCreate = (path: string) => {
    setCreateTarget(path)
    setFolderName('')
  }

  const confirmCreate = async () => {
    if (createTarget === null) return
    const name = folderName.trim()
    if (name === '') return
    setMutating(true)
    const created = await explorer.createDirectory(createTarget, name)
    setMutating(false)
    if (created !== null) setCreateTarget(null)
  }

  const openRename = (target: { path: string; name: string }) => {
    setRenameTarget(target)
    setRenameName(target.name)
    setRenameError(null)
  }

  const closeRename = () => {
    if (mutating) return
    setRenameTarget(null)
    setRenameError(null)
  }

  const refreshExplorer = async () => {
    if (explorer.path === null || refreshing) return
    setRefreshing(true)
    try {
      await explorer.refresh()
    } finally {
      setRefreshing(false)
    }
  }

  const confirmRename = async () => {
    if (renameTarget === null) return
    const name = renameName.trim()
    if (name === '') {
      setRenameError(t('folderNav.invalidFolderName'))
      return
    }
    if (name === renameTarget.name) {
      setRenameTarget(null)
      return
    }
    setMutating(true)
    setRenameError(null)
    const result = await explorer.renameDirectory(renameTarget.path, name)
    setMutating(false)
    if (result.path !== null) {
      setRenameTarget(null)
    } else {
      setRenameError(t(result.errorKey ?? 'folderNav.renameFolderError'))
    }
  }

  const confirmDelete = async () => {
    if (deleteTarget === null) return
    setMutating(true)
    const deleted = await explorer.deleteDirectory(deleteTarget)
    setMutating(false)
    if (deleted) setDeleteTarget(null)
  }

  // The tree is lazy, so a search can only match nodes that have been listed.
  // Listing the three roots on demand makes the filter useful without ever
  // walking the whole filesystem.
  useEffect(() => {
    if (needle === '') return
    for (const root of explorer.roots) void explorer.loadChildren(root.path)
  }, [needle, explorer.roots, explorer.loadChildren])

  const rootItems = useMemo<TreeItem[]>(() => explorer.roots.map((root) => {
    if (root.key === 'computer') {
      return {
        path: root.path,
        label: t('folderNav.computer'),
        icon: <HardDrivesIcon size={15} aria-hidden="true" />,
        rootKey: root.key,
      }
    }
    if (root.key === 'images') {
      return {
        path: root.path,
        label: t('folderNav.images'),
        icon: <ImageSquareIcon size={15} aria-hidden="true" />,
        rootKey: root.key,
      }
    }
    return {
      path: root.path,
      label: t('folderNav.home'),
      icon: <HouseIcon size={15} aria-hidden="true" />,
      rootKey: root.key,
    }
  }), [explorer.roots, t])

  const visibleRoots = needle === ''
    ? rootItems
    : rootItems.filter((item) => {
        if (normalize(item.label).includes(needle)) return true
        const child = (explorer.treeChildren[item.path] ?? []).find((entry) =>
          subtreeMatches(entry, needle, explorer.treeChildren),
        )
        return child !== undefined
      })

  const photoCount = explorer.entries.filter((entry) => entry.isPhoto).length

  return (
    <section className={classes.panel} aria-label={t('folderNav.explorer')}>
      <div className={classes.header}>
        <Text fw={600} size="sm" className={classes.title}>
          {t('folderNav.explorer')}
        </Text>
        <Tooltip label={t('settings.left')} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            className={classes.dockButton}
            data-active={preferences.explorerPosition === 'left' || undefined}
            aria-label={t('settings.left')}
            aria-pressed={preferences.explorerPosition === 'left'}
            onClick={() => setExplorerPosition('left')}
          >
            <CaretLeftIcon size={15} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('settings.right')} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            className={classes.dockButton}
            data-active={preferences.explorerPosition === 'right' || undefined}
            aria-label={t('settings.right')}
            aria-pressed={preferences.explorerPosition === 'right'}
            onClick={() => setExplorerPosition('right')}
          >
            <CaretRightIcon size={15} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('folderNav.createFolder')} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            aria-label={t('folderNav.createFolder')}
            disabled={blocked || mutating || explorer.path === null}
            onClick={() => { if (explorer.path !== null) openCreate(explorer.path) }}
          >
            <FolderPlusIcon size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('folderNav.refresh')} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            aria-label={t('folderNav.refresh')}
            disabled={blocked || explorer.path === null || refreshing}
            onClick={() => void refreshExplorer()}
          >
            <ArrowsClockwiseIcon className={refreshing ? photoStripClasses.loading : undefined} size={16} />
          </ActionIcon>
        </Tooltip>
        <Tooltip label={t('folderNav.closeExplorer')} withArrow>
          <ActionIcon
            variant="subtle"
            size="sm"
            aria-label={t('folderNav.closeExplorer')}
            onClick={onClose}
          >
            <XIcon size={15} />
          </ActionIcon>
        </Tooltip>
      </div>
      <Text size="xs" c="dimmed">{t('folderNav.explorerHint')}</Text>

      <TextInput
        size="xs"
        className={classes.search}
        aria-label={t('folderNav.search')}
        placeholder={t('folderNav.searchPlaceholder')}
        leftSection={<MagnifyingGlassIcon size={14} />}
        disabled={blocked || explorer.roots.length === 0}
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

      <div className={classes.tree} aria-busy={explorer.loading}>
        {explorer.errorKey === 'folderNav.desktopOnly' ? (
          <div className={classes.empty}>
            <FolderOpenIcon size={24} aria-hidden="true" />
            <Text size="sm" c="dimmed">{t('folderNav.desktopOnly')}</Text>
          </div>
        ) : explorer.roots.length === 0 ? (
          <div className={classes.empty}>
            <Loader size="sm" />
            <Text size="sm" c="dimmed">{t('folderNav.loading')}</Text>
          </div>
        ) : visibleRoots.length === 0 ? (
          <div className={classes.empty}>
            <MagnifyingGlassIcon size={24} aria-hidden="true" />
            <Text size="sm" c="dimmed">{t('folderNav.nothingFound')}</Text>
          </div>
        ) : visibleRoots.map((item) => (
          <TreeBranch
            key={item.path}
            item={item}
            depth={0}
            needle={needle}
            explorer={explorer}
            disabled={blocked}
            mutating={mutating}
            onSelect={onSelectFolder}
            onCreate={openCreate}
            onRename={openRename}
            onDelete={setDeleteTarget}
          />
        ))}
      </div>

      {explorer.errorKey !== null && explorer.errorKey !== 'folderNav.desktopOnly' && (
        <Text c="red" size="xs" role="alert" className={classes.error}>
          {t(explorer.errorKey)}
        </Text>
      )}

      {explorer.recent.length > 0 && (
        <div className={classes.recent}>
          <Text size="xs" className={classes.sectionTitle}>{t('folderNav.recent')}</Text>
          {explorer.recent.slice(0, 4).map((path) => (
            <button
              key={path}
              type="button"
              className={classes.recentItem}
              disabled={blocked}
              title={path}
              onClick={() => onSelectFolder(path)}
            >
              <ClockCounterClockwiseIcon size={14} aria-hidden="true" />
              <span className={classes.locationName}>{explorerLabel(path)}</span>
            </button>
          ))}
        </div>
      )}

      <div className={classes.footer}>
        <div className={classes.current}>
          <Text size="xs" fw={600} truncate className={classes.locationName}>
            {explorer.path === null ? t('folderNav.library') : explorerLabel(explorer.path)}
          </Text>
          {explorer.path !== null && (
            <Badge size="xs" variant="subtle">
              {t('folderNav.photosCount', { count: photoCount })}
            </Badge>
          )}
        </div>
        <button
          type="button"
          className={classes.footerButton}
          disabled={blocked}
          onClick={onOpenFolder}
        >
          <FolderOpenIcon size={15} aria-hidden="true" />
          {t('folderNav.openFolder')}
        </button>
      </div>

      <Modal
        opened={createTarget !== null}
        onClose={() => { if (!mutating) setCreateTarget(null) }}
        title={t('folderNav.createFolderTitle')}
        centered
        size="sm"
      >
        <TextInput
          data-autofocus
          label={t('folderNav.newFolderName')}
          value={folderName}
          onChange={(event) => setFolderName(event.currentTarget.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') void confirmCreate() }}
          disabled={mutating}
        />
        <Group mt="xl" justify="flex-end">
          <Button variant="default" onClick={() => setCreateTarget(null)} disabled={mutating}>
            {t('confirm.cancel')}
          </Button>
          <Button onClick={() => void confirmCreate()} loading={mutating} disabled={folderName.trim() === ''}>
            {t('folderNav.createFolderConfirm')}
          </Button>
        </Group>
      </Modal>

      <Modal
        opened={renameTarget !== null}
        onClose={closeRename}
        title={t('folderNav.renameFolderTitle')}
        centered
        size="sm"
      >
        <TextInput
          data-autofocus
          label={t('folderNav.newFolderName')}
          value={renameName}
          error={renameError ?? undefined}
          onChange={(event) => {
            setRenameName(event.currentTarget.value)
            setRenameError(null)
          }}
          onFocus={(event) => event.currentTarget.select()}
          onKeyDown={(event) => { if (event.key === 'Enter') void confirmRename() }}
          disabled={mutating}
        />
        <Group mt="xl" justify="flex-end">
          <Button variant="default" onClick={closeRename} disabled={mutating}>
            {t('confirm.cancel')}
          </Button>
          <Button
            onClick={() => void confirmRename()}
            loading={mutating}
            disabled={renameName.trim() === ''}
          >
            {t('folderNav.renameFolderConfirm')}
          </Button>
        </Group>
      </Modal>

      <ConfirmDialog
        opened={deleteTarget !== null}
        onClose={() => { if (!mutating) setDeleteTarget(null) }}
        onConfirm={() => void confirmDelete()}
        title={t('folderNav.deleteFolderTitle')}
        message={t('folderNav.deleteFolderMessage', { name: explorerLabel(deleteTarget ?? '') })}
        confirmLabel={t('folderNav.deleteFolderConfirm')}
        confirmColor="red"
        loading={mutating}
      />
    </section>
  )
}
