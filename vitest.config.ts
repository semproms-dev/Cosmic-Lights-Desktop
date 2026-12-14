import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', environment: 'node', include: ['tests/*.test.ts'] } },
      { test: { name: 'ui', environment: 'jsdom', include: ['tests/ui/*.test.tsx'], setupFiles: ['tests/ui/setup.ts'] } },
    ],
    clearMocks: true,
    coverage: {
      provider: 'v8',
      include: [
        'src/editor/{editorHistory,editorReducer,geometry,rotation,sidecar}.ts',
        'src/preferences/PreferencesProvider.tsx',
        'src/components/modals/screen/Accessibility.screen.modal.tsx',
        'src/components/welcome/WelcomeScreen.tsx',
      ],
      reporter: ['text', 'html'],
    },
  },
})
