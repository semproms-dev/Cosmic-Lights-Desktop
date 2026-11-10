import type { ThemePresetId } from './preferences'

export const THEME_PRESETS: ReadonlyArray<{ id: ThemePresetId; label: string; color: string }> = [
  { id: 'violet', label: 'Violet', color: 'violet' },
  { id: 'pink', label: 'Pink', color: 'pink' },
  { id: 'yellow', label: 'Yellow', color: 'yellow' },
  { id: 'blue', label: 'Blue', color: 'blue' },
  { id: 'teal', label: 'Teal', color: 'teal' },
  { id: 'orange', label: 'Orange', color: 'orange' },
  { id: 'green', label: 'Green', color: 'green' },
  { id: 'grape', label: 'Grape', color: 'grape' },
]
