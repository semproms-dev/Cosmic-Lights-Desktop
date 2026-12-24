import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconBrush,
  IconFolderOpen,
  IconFolderSearch,
  IconInfoCircle,
  IconKeyboard,
  IconSettings,
  IconTrash,
  IconCrop,
  IconMask,
  IconGift,
  IconHistory,
  IconFileExport,
  IconZoomReset,
} from '@tabler/icons-react'
import { IconBase } from 'react-icons/lib'

/** Stable identifier of an action a keyboard shortcut can trigger. */
export type ShortcutActionId =
  | 'openImage'
  | 'resetAll'
  | 'undo'
  | 'redo'
  | 'showShortcuts'
  | 'brushSmaller'
  | 'brushLarger'
  | 'basicPanel'
  | 'colorPanel'
  | 'detailsPanel'
  | 'effectsPanel'
  | 'curvesPanel'
  | 'masksTool'
  | 'cropTool'
  | 'shortcutsTool'
  | 'presetsTool'
  | 'historyTool'
  | 'exportTool'
  | 'explorerTool'
  | 'infoTool'
  | 'trashTool'

/** Grouping used to lay out the reference panel. */
export type ShortcutCategory = 'File' | 'Edit'  | 'View' | 'Masks' | 'Panel'

/** Any Tabler icon component (they all share one type). */
type ShortcutIcon = typeof IconInfoCircle

/**
 * A single shortcut definition: its display metadata plus the action `id` the
 * dispatcher maps to a handler. It carries an `id`, not a closure, so the
 * reference panel can render it without touching the editor store.
 */
export interface ShortcutDef {
  id: ShortcutActionId
  /** Combo in Mantine `useHotkeys` syntax, e.g. `'mod+O'`, `'shift+mod+Z'`, `'?'`. */
  combo: string
  /** i18n key for the short label shown in the reference panel. */
  labelKey: string
  category: ShortcutCategory
  icon: ShortcutIcon
  /** When `false`, shown as "soon" in the reference and its handler is a no-op. */
  enabled?: boolean
}

/**
 * The single source of truth for keyboard shortcuts. The dispatcher builds its
 * bindings from this array and the reference panel renders from it, so adding an
 * entry updates both — they can never drift apart.
 */
export const SHORTCUTS: ShortcutDef[] = [
  { id: 'openImage', combo: 'mod+O', labelKey: 'topNav.openFile', category: 'File', icon: IconFolderOpen },
  { id: 'resetAll', combo: 'mod+shift+R', labelKey: 'confirm.resetTitle', category: 'Edit', icon: IconZoomReset },
  { id: 'undo', combo: 'mod+Z', labelKey: 'topNav.undo', category: 'Edit', icon: IconArrowBackUp, enabled: true },
  { id: 'redo', combo: 'mod+shift+Z', labelKey: 'topNav.redo', category: 'Edit', icon: IconArrowForwardUp, enabled: true },
  { id: 'showShortcuts', combo: '?', labelKey: 'shortcuts.showShortcuts', category: 'View', icon: IconKeyboard },
  { id: 'brushLarger', combo: 'mod++', labelKey: 'shortcuts.brushLarger', category: 'Masks', icon: IconBrush, enabled: true },
  { id: 'brushSmaller', combo: 'mod+-', labelKey: 'shortcuts.brushSmaller', category: 'Masks', icon: IconBrush, enabled: true },
  { id: 'basicPanel', combo: 'Alt+Shift+F1', labelKey: 'shortcuts.basicPanel', category: 'Panel', icon: IconSettings, enabled: true },
  { id: 'colorPanel', combo: 'Alt+Shift+F2', labelKey: 'shortcuts.colorPanel', category: 'Panel', icon: IconSettings, enabled: true },
  { id: 'detailsPanel', combo: 'Alt+Shift+F3', labelKey: 'shortcuts.detailsPanel', category: 'Panel', icon: IconSettings, enabled: true },
  { id: 'effectsPanel', combo: 'Alt+Shift+F4', labelKey: 'shortcuts.effectsPanel', category: 'Panel', icon: IconSettings, enabled: true },
  { id: 'curvesPanel', combo: 'Alt+Shift+F5', labelKey: 'shortcuts.curvesPanel', category: 'Panel', icon: IconSettings, enabled: true },
  { id: 'masksTool', combo: 'Alt+Shift+F6', labelKey: 'shortcuts.masksTool', category: 'Panel', icon: IconMask, enabled: true },
  { id: 'cropTool', combo: 'Alt+Shift+F7', labelKey: 'shortcuts.cropTool', category: 'Panel', icon: IconCrop, enabled: true },
  { id: 'shortcutsTool', combo: 'Alt+Shift+F8', labelKey: 'shortcuts.shortcutsTool', category: 'Panel', icon: IconKeyboard, enabled: true },
  { id: 'presetsTool', combo: 'Alt+Shift+F9', labelKey: 'shortcuts.presetsTool', category: 'Panel', icon: IconGift, enabled: true },
  { id: 'historyTool', combo: 'Alt+Shift+F10', labelKey: 'shortcuts.historyTool', category: 'Panel', icon: IconHistory, enabled: true },
  { id: 'exportTool', combo: 'Alt+Shift+F11', labelKey: 'shortcuts.exportTool', category: 'Panel', icon: IconFileExport, enabled: true },
  { id: 'explorerTool', combo: 'Alt+Shift+F12', labelKey: 'shortcuts.explorerTool', category: 'Panel', icon: IconFolderSearch, enabled: true },
  { id: 'infoTool', combo: 'Alt+Shift+I', labelKey: 'shortcuts.infoTool', category: 'Panel', icon: IconInfoCircle, enabled: true },
  { id: 'trashTool', combo: 'Alt+Shift+T', labelKey: 'shortcuts.trashTool', category: 'Panel', icon: IconTrash, enabled: true },
]

// `mod` is Cmd on macOS and Ctrl elsewhere; resolve which for display only.
const IS_MAC =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const KEY_LABEL: Record<string, string> = IS_MAC
  ? { mod: '⌘', shift: '⇧', alt: '⌥', ctrl: '⌃' }
  : { mod: 'Ctrl', shift: 'Shift', alt: 'Alt', ctrl: 'Ctrl' }

/**
 * Formats a combo string into its display keys, e.g. `'shift+mod+Z'` →
 * `['Shift', 'Ctrl', 'Z']` (or the mac symbols). Pure and platform-aware.
 *
 * @param combo - The combo in `useHotkeys` syntax.
 * @returns The ordered list of key labels to render as `<Kbd>`.
 */
export const formatCombo = (combo: string): string[] => {
  // `mod++` encodes the plus key; keep its final empty token as `+`.
  const keys = combo === 'mod++' ? ['mod', '+'] : combo.split('+')
  return keys.map((k) => KEY_LABEL[k] ?? k.toUpperCase())
}
