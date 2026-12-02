export type PanelPosition = 'left' | 'right'
export type MenuPosition = 'left' | 'right'
export type NavBarPosition = 'top' | 'bottom'
export type LanguageCode = 'en' | 'es' | 'ca'
export type Appearance = 'light' | 'gray' | 'dark' | 'auto'
export type HighContrast = 'auto' | 'on' | 'off'
export type FocusRing = 'auto' | 'always' | 'never'
export type ThemePresetId = 'violet' | 'pink' | 'yellow' | 'blue' | 'teal' | 'orange' | 'green' | 'grape'

export interface Preferences {
  panelPosition: PanelPosition
  explorerPosition: PanelPosition
  fontSize: number
  language: LanguageCode
  helper: boolean
  menuPosition: MenuPosition
  navBarPosition: NavBarPosition
  reduceMotion: boolean
  highContrast: HighContrast
  focusRing: FocusRing
  appearance: Appearance
  theme: ThemePresetId
}

export const DEFAULT_PREFERENCES: Preferences = {
  panelPosition: 'right',
  explorerPosition: 'left',
  fontSize: 16,
  language: 'es',
  helper: true,
  menuPosition: 'left',
  navBarPosition: 'top',
  reduceMotion: false,
  highContrast: 'auto',
  focusRing: 'auto',
  appearance: 'dark',
  theme: 'pink',
}

export const MIN_FONT_SIZE = 15
export const MAX_FONT_SIZE = 25
export const PREFERENCES_STORAGE_KEY = 'cosmiclights.preferences'
