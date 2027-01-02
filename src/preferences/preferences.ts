export type PanelPosition = 'left' | 'right'
export type MenuPosition = 'left' | 'right'
export type NavBarPosition = 'top' | 'bottom'
export type LanguageCode = 'en' | 'es' | 'ca'
export type Appearance = 'light' | 'gray' | 'dark' | 'auto'
export type HighContrast = 'auto' | 'on' | 'off'
export type FocusRing = 'auto' | 'always' | 'never'
export type UiSize = 'normal' | 'large' | 'larger';
export type ThemePresetId = 'violet' | 'pink' | 'yellow' | 'blue' | 'teal' | 'orange' | 'green' | 'grape'

export const APPEARANCE_OPTIONS: ReadonlyArray<{ value: Appearance; labelKey: string }> = [
  { value: 'light', labelKey: 'settings.appearanceLight' },
  { value: 'gray', labelKey: 'settings.appearanceGray' },
  { value: 'dark', labelKey: 'settings.appearanceDark' },
  { value: 'auto', labelKey: 'settings.appearanceAuto' },
];

export const PANEL_POSITION_OPTIONS: ReadonlyArray<{value: PanelPosition; labelKey: string }> = [
  { value: 'right', labelKey: 'settings.right'},
  { value: 'left', labelKey: 'settings.left'}
];

export const UI_SIZE_OPTIONS: ReadonlyArray<{ value: UiSize; labelKey: string }> = [
  { value: 'normal', labelKey: 'settings.normal' },
  { value: 'large', labelKey: 'settings.large' },
  { value: 'larger', labelKey: 'settings.larger' },
]

export interface Preferences {
  panelPosition: PanelPosition
  advancedMenuPosition: PanelPosition;
  explorerPosition: PanelPosition
  lateralMenuPosition: PanelPosition
  fontSize: number
  language: LanguageCode
  helper: boolean
  menuPosition: MenuPosition
  navBarPosition: NavBarPosition
  carouselPosition: NavBarPosition
  reduceMotion: boolean
  highContrast: HighContrast
  focusRing: FocusRing
  appearance: Appearance
  theme: ThemePresetId
  uiSize: UiSize
  histogram: boolean
  overExposure: boolean
  subExposure: boolean
  showWarningMessage: boolean
}

export const DEFAULT_PREFERENCES: Preferences = {
  panelPosition: 'left',
  advancedMenuPosition: 'left',
  explorerPosition: 'right',
  lateralMenuPosition: 'left',
  fontSize: 16,
  language: 'es',
  helper: true,
  menuPosition: 'left',
  navBarPosition: 'top',
  carouselPosition: 'bottom',
  reduceMotion: false,
  highContrast: 'auto',
  focusRing: 'auto',
  appearance: 'dark',
  theme: 'pink',
  uiSize: 'normal',
  histogram: true,
  overExposure: false,
  subExposure: false,
  showWarningMessage: true
}

export const MIN_FONT_SIZE = 15
export const MAX_FONT_SIZE = 25
export const PREFERENCES_STORAGE_KEY = 'cosmiclights.preferences'
