import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import en from './locales/en/common.json'
import es from './locales/es/common.json'
import ca from './locales/ca/common.json'
import { DEFAULT_PREFERENCES, PREFERENCES_STORAGE_KEY, type Preferences } from './preferences/preferences'

const ENABLED_LANGUAGES: Preferences['language'][] = ['en', 'es', 'ca']

function loadLanguage(): Preferences['language'] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? 'null')
    if (value !== null && typeof value === 'object' && 'language' in value) {
      const language = (value as Preferences).language
      if (ENABLED_LANGUAGES.includes(language)) return language
    }
  } catch {
    // Fall back to the default language when storage is unavailable or corrupt.
  }
  return DEFAULT_PREFERENCES.language
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { common: en },
    es: { common: es },
    ca: { common: ca },
  },
  lng: loadLanguage(),
  fallbackLng: 'en',
  ns: ['common'],
  defaultNS: 'common',
  interpolation: { escapeValue: false },
})

export default i18n
