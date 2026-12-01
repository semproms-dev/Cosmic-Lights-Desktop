import { readFile } from 'node:fs/promises'
import { homedir, platform } from 'node:os'
import { join } from 'node:path'

interface EndpointInfo {
  port: number
  token: string
  pid: number
}

/** App-data location written by `src-tauri/src/mcp_bridge.rs`. */
function endpointFile(): string {
  const override = process.env.COSMICLIGHTS_MCP_ENDPOINT_FILE
  if (override !== undefined) return override
  const identifier = 'com.semproms.cosmiclights'
  switch (platform()) {
    case 'win32':
      return join(
        process.env.APPDATA ?? join(homedir(), 'AppData', 'Roaming'),
        identifier,
        'mcp-bridge.json',
      )
    case 'darwin':
      return join(homedir(), 'Library', 'Application Support', identifier, 'mcp-bridge.json')
    default:
      return join(
        process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share'),
        identifier,
        'mcp-bridge.json',
      )
  }
}

/**
 * Sends one method to the running app. The token never leaves this process:
 * the bridge listens only on 127.0.0.1 and rejects requests without it.
 */
export async function callApp(
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  let endpoint: EndpointInfo
  try {
    endpoint = JSON.parse(await readFile(endpointFile(), 'utf8')) as EndpointInfo
  } catch {
    throw new Error(
      'Cosmic Lights is not running (or has never started its MCP bridge). '
      + 'Open the app and try again.',
    )
  }

  const url = process.env.COSMICLIGHTS_MCP_URL ?? `http://127.0.0.1:${endpoint.port}/call`
  const token = process.env.COSMICLIGHTS_MCP_TOKEN ?? endpoint.token
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-cosmiclights-token': token,
      },
      body: JSON.stringify({ method, params }),
      signal: AbortSignal.timeout(310_000),
    })
  } catch {
    throw new Error(
      `Could not reach Cosmic Lights at ${url}. Make sure the app is open; if it was `
      + 'reopened recently, wait a moment and retry.',
    )
  }

  const body = (await response.json()) as { ok: boolean; value?: unknown; error?: string }
  if (!response.ok || !body.ok) {
    throw new Error(body.error ?? `Cosmic Lights bridge returned HTTP ${response.status}`)
  }
  return body.value
}
