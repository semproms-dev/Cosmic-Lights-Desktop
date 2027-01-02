import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import {
  APPEARANCE_OPTIONS,
  DEFAULT_PREFERENCES,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  PREFERENCES_STORAGE_KEY,
  UI_SIZE_OPTIONS,
} from './preferences'
import i18n from '../i18n'
import type {
  Appearance,
  FocusRing,
  HighContrast,
  LanguageCode,
  MenuPosition,
  NavBarPosition,
  PanelPosition,
  Preferences,
  ThemePresetId,
  UiSize,
} from './preferences'
import { ENABLED_LANGUAGES } from '../utils'

interface PreferencesContextValue {
  preferences: Preferences
  resetPreferences: () => void
  setPanelPosition: (value: PanelPosition) => void
  setExplorerPosition: (value: PanelPosition) => void
  setLateralMenuPosition: (value: PanelPosition) => void
  setFontSize: (value: number) => void
  setLanguage: (value: LanguageCode) => void
  setHelpers: (value: boolean) => void
  setMenuPosition: (value: MenuPosition) => void
  setNavBarPosition: (value: NavBarPosition) => void
  setCarouselPosition: (value: NavBarPosition) => void
  setReduceMotion: (value: boolean) => void
  setHighContrast: (value: HighContrast) => void
  setFocusRing: (value: FocusRing) => void
  setAppearance: (value: Appearance) => void
  setTheme: (value: ThemePresetId) => void
  setUiSize: (value: UiSize) => void
  setHistogram: (value: boolean) => void
  setOverExposure: (value: boolean) => void
  setSubExposure: (value: boolean) => void
  setAdvancedMenuPosition: (value: PanelPosition) => void
  setShowWarningMessage: (value: boolean) => void
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null)


function loadPreferences(): Preferences {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? 'null')
    if (value === null || typeof value !== 'object') return DEFAULT_PREFERENCES
    const merged = { ...DEFAULT_PREFERENCES, ...value } as Preferences
    if (!ENABLED_LANGUAGES.includes(merged.language)) {
      merged.language = DEFAULT_PREFERENCES.language
    }
    // Older builds stored the translated label (e.g. "Claro") instead of the
    // appearance id, which leaves Mantine without a valid color scheme.
    if (!APPEARANCE_OPTIONS.some(({ value: appearance }) => appearance === merged.appearance)) {
      merged.appearance = DEFAULT_PREFERENCES.appearance
    }
    if (!UI_SIZE_OPTIONS.some(({ value: uiSize }) => uiSize === merged.uiSize)) {
      merged.uiSize = DEFAULT_PREFERENCES.uiSize
    }
    return merged
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<Preferences>(loadPreferences)

  const update = useCallback((patch: Partial<Preferences>) => {
    setPreferences(current => ({ ...current, ...patch }))
  }, [])

  const resetPreferences = useCallback(() => {
    setPreferences({ ...DEFAULT_PREFERENCES })
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences))
    } catch {
      // Preferences remain active for this session when storage is unavailable.
    }
  }, [preferences])

  useLayoutEffect(() => {
    const root = document.documentElement
    const uiScale = preferences.uiSize === 'large' ? 1.15 : preferences.uiSize === 'larger' ? 1.3 : 1
    root.style.fontSize = `${preferences.fontSize * uiScale}px`
    root.lang = preferences.language
    root.setAttribute('data-high-contrast', preferences.highContrast)
    root.setAttribute('data-focus-ring', preferences.focusRing)
    root.setAttribute('data-ui-scale', preferences.uiSize)
    root.setAttribute('data-theme', preferences.theme)
    root.toggleAttribute('data-reduce-motion', preferences.reduceMotion)

    if (preferences.appearance === 'gray') {
      root.setAttribute('data-appearance', 'gray')
    } else {
      root.removeAttribute('data-appearance')
    }

    void i18n.changeLanguage(preferences.language)
  }, [preferences])

  const value = useMemo<PreferencesContextValue>(() => ({
    preferences,
    resetPreferences,
    setPanelPosition: panelPosition => update({ panelPosition }),
    setExplorerPosition: explorerPosition => update({ explorerPosition }),
    setLateralMenuPosition: lateralMenuPosition => update({ lateralMenuPosition }),
    setFontSize: fontSize => update({ fontSize: Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, Math.round(fontSize))) }),
    setLanguage: language => update({ language }),
    setHelpers: helper => update({ helper }),
    setMenuPosition: menuPosition => update({ menuPosition }),
    setNavBarPosition: navBarPosition => update({ navBarPosition }),
    setCarouselPosition: carouselPosition => update({ carouselPosition }),
    setReduceMotion: reduceMotion => update({ reduceMotion }),
    setHighContrast: highContrast => update({ highContrast }),
    setFocusRing: focusRing => update({ focusRing }),
    setAppearance: appearance => update({ appearance }),
    setTheme: theme => update({ theme }),
    setUiSize: uiSize => update({ uiSize }),
    setHistogram: histogram => update({ histogram }),
    setOverExposure: overExposure => update( {overExposure} ),
    setSubExposure: subExposure => update ( {subExposure} ),
    setAdvancedMenuPosition: advancedMenuPosition => update ( {advancedMenuPosition} ),
    setShowWarningMessage: showWarningMessage => update ( {showWarningMessage} )
  }), [preferences, resetPreferences, update])

  return <PreferencesContext value={value}>{children}</PreferencesContext>
}

export function usePreferences() {
  const value = useContext(PreferencesContext)
  if (value === null) throw new Error('usePreferences must be used within PreferencesProvider')
  return value
}
