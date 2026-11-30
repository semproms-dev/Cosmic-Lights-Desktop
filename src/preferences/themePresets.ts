import type { ThemePresetId } from './preferences'

export const THEME_PRESETS: ReadonlyArray<{ id: ThemePresetId; labelKey: string; color: string }> = [
  { id: 'violet', labelKey: 'settings.themeViolet', color: 'violet' },
  { id: 'pink', labelKey: 'settings.themePink', color: 'pink' },
  { id: 'yellow', labelKey: 'settings.themeYellow', color: 'yellow' },
  { id: 'blue', labelKey: 'settings.themeBlue', color: 'blue' },
  { id: 'teal', labelKey: 'settings.themeTeal', color: 'teal' },
  { id: 'orange', labelKey: 'settings.themeOrange', color: 'orange' },
  { id: 'green', labelKey: 'settings.themeGreen', color: 'green' },
  { id: 'grape', labelKey: 'settings.themeGrape', color: 'grape' },
]
