import { fireEvent, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, test, vi } from 'vitest'
import { SettingsModal } from '../../src/components/modals/Settings.modal'
import { renderUi } from './render'
import i18n from '../../src/i18n'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), copy: vi.fn().mockResolvedValue(undefined) }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }))

beforeEach(async () => {
  mocks.invoke.mockReset()
  // jsdom does not implement the FontFaceSet used by Mantine autosize.
  Object.defineProperty(document, 'fonts', { configurable: true, value: new EventTarget() })
  await i18n.changeLanguage('es')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: mocks.copy } })
})

test('settings exposes a copyable MCP configuration using the native executable path', async () => {
  mocks.invoke.mockResolvedValue('/usr/bin/cosmiclights-mcp')
  renderUi(<SettingsModal />)
  fireEvent.click(screen.getByRole('tab', { name: 'MCP' }))
  const config = await screen.findByRole('textbox', { name: 'Configuración MCP' })
  await waitFor(() => expect((config as HTMLTextAreaElement).value).toContain('/usr/bin/cosmiclights-mcp'))
  fireEvent.click(screen.getByRole('button', { name: 'Copiar configuración' }))
  await screen.findByRole('button', { name: 'Copiado' })
  expect(JSON.parse(mocks.copy.mock.calls[mocks.copy.mock.calls.length - 1][0])).toEqual({
    mcpServers: { 'cosmic-lights': { command: '/usr/bin/cosmiclights-mcp', args: [] } },
  })
  expect(mocks.invoke).toHaveBeenCalledWith('mcp_server_path')
})

test('settings shows a missing-sidecar error instead of offering a broken configuration', async () => {
  mocks.invoke.mockRejectedValue(new Error('MCP executable is missing'))
  renderUi(<SettingsModal />)
  fireEvent.click(screen.getByRole('tab', { name: 'MCP' }))
  await screen.findByText('MCP executable is missing')
  expect(screen.queryByRole('button', { name: 'Copiar configuración' })).not.toBeInTheDocument()
})
