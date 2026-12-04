import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// Exercise the real stdio protocol and HTTP client, for Node and the sidecar.
test('MCP initialization, tools, validation, errors and cancellation', { timeout: 15_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'cosmiclights-mcp-test-'))
  const calls = []
  let finishDenoise
  const bridge = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    const call = JSON.parse(body)
    calls.push(call)
    assert.equal(request.headers['x-cosmiclights-token'], 'test-token')
    if (call.method === 'denoise.start') {
      await new Promise((resolve) => { finishDenoise = resolve })
    }
    if (call.method === 'denoise.cancel') finishDenoise?.()
    const failed = call.method === 'photos.open_folder'
    response.writeHead(failed ? 400 : 200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(failed
      ? { ok: false, error: 'Could not open folder' }
      : { ok: true, value: { method: call.method } }))
  })
  await new Promise((resolve) => bridge.listen(0, '127.0.0.1', resolve))
  const endpoint = join(directory, 'endpoint.json')
  await writeFile(endpoint, JSON.stringify({ port: bridge.address().port, token: 'test-token', pid: process.pid }))
  const standalone = process.env.MCP_TEST_EXECUTABLE
  const child = spawn(standalone ?? process.execPath, standalone ? [] : [resolve('packages/mcp-server/dist/index.js')], {
    env: { ...process.env, COSMICLIGHTS_MCP_ENDPOINT_FILE: endpoint }, stdio: ['pipe', 'pipe', 'pipe'],
  })
  t.after(async () => {
    finishDenoise?.()
    child.kill()
    bridge.closeAllConnections()
    await new Promise((resolve) => bridge.close(resolve))
    await rm(directory, { recursive: true, force: true })
  })
  let id = 0
  let stderr = ''
  child.stderr.on('data', (data) => { stderr += data })
  const pending = new Map()
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line)
    pending.get(message.id)?.(message)
    pending.delete(message.id)
  })
  child.on('exit', () => {
    for (const resolve of pending.values()) resolve({ error: `server exited: ${stderr}` })
    pending.clear()
  })
  function send(method, params) {
    const requestId = ++id
    const result = new Promise((resolve) => pending.set(requestId, resolve))
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n')
    return result
  }
  const initialized = await send('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'regression-test', version: '1' },
  })
  assert.ok(initialized.result, JSON.stringify(initialized))
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n')
  const list = await send('tools/list', {})
  assert.ok(list.result.tools.some((tool) => tool.name === 'cosmiclights_cancel_denoise'))
  const call = (name, args = {}) => send('tools/call', { name, arguments: args })
  const status = await call('cosmiclights_status')
  assert.equal(JSON.parse(status.result.content[0].text).method, 'status')
  for (const points of [[], [{ x: 0, y: 0 }], [{ x: 0, y: 0 }, { x: 0, y: 255 }],
    [{ x: 0, y: 0 }, { x: 260, y: 255 }], [{ x: 255, y: 0 }, { x: 0, y: 255 }]]) {
    const invalid = await call('cosmiclights_set_curve', { channel: 'rgb', points })
    assert.ok(invalid.error || invalid.result.isError)
  }
  assert.ok(!calls.some((entry) => entry.method === 'curve.set'))
  const valid = await call('cosmiclights_set_curve', { channel: 'rgb', points: [{ x: 0, y: 0 }, { x: 255, y: 255 }] })
  assert.equal(valid.result.isError, undefined)
  const missing = await call('cosmiclights_open_folder', { path: '/missing' })
  assert.equal(missing.result.isError, true)
  assert.match(missing.result.content[0].text, /Could not open folder/)
  const denoise = call('cosmiclights_denoise')
  const deadline = Date.now() + 3000
  while (!finishDenoise) {
    assert.ok(Date.now() < deadline, 'denoise never reached the bridge')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  const cancel = await call('cosmiclights_cancel_denoise')
  assert.equal(cancel.result.isError, undefined)
  assert.equal((await denoise).result.isError, undefined)
})
