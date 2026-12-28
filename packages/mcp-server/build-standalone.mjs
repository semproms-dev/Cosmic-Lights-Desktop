import { mkdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { accessSync, constants } from 'node:fs'

const target = process.env.COSMICLIGHTS_RUST_TARGET ?? process.env.TAURI_ENV_TARGET_TRIPLE ?? rustTarget()
const bunTarget = process.env.COSMICLIGHTS_BUN_TARGET ?? bunTargetFor(target)
const extension = target.includes('windows') ? '.exe' : ''
const outfile = resolve(`src-tauri/binaries/cosmiclights-mcp-${target}${extension}`)

await mkdir(resolve('src-tauri/binaries'), { recursive: true })
const bun = process.env.BUN ?? 'bun'
const result = spawnSync(bun, [
  'build',
  'packages/mcp-server/src/index.ts',
  '--compile',
  `--target=${bunTarget}`,
  `--outfile=${outfile}`,
], { stdio: 'inherit' })

if (result.error?.code === 'ENOENT') {
  // `tauri dev` should remain usable on machines that only have Node/pnpm.
  // A previously built sidecar is sufficient for development; release builds
  // still fail below when there is no sidecar to package.
  try {
    accessSync(outfile, constants.X_OK)
    console.warn(`Bun was not found; reusing existing MCP sidecar: ${outfile}`)
    process.exit(0)
  } catch {
    throw new Error(
      `Bun is required to build the MCP sidecar, but was not found in PATH. `
      + `Install Bun 1.3.5+ or set BUN=/path/to/bun. Expected output: ${outfile}`,
    )
  }
}
if (result.error) throw result.error
if (result.status !== 0) process.exit(result.status ?? 1)

console.log(`Built MCP server for ${target}: ${outfile}`)

function rustTarget() {
  if (process.platform === 'win32' && process.arch === 'x64') return 'x86_64-pc-windows-msvc'
  if (process.platform === 'darwin' && process.arch === 'arm64') return 'aarch64-apple-darwin'
  if (process.platform === 'darwin' && process.arch === 'x64') return 'x86_64-apple-darwin'
  if (process.platform === 'linux' && process.arch === 'x64') return 'x86_64-unknown-linux-gnu'
  if (process.platform === 'linux' && process.arch === 'arm64') return 'aarch64-unknown-linux-gnu'
  throw new Error(`Unsupported MCP build host: ${process.platform}/${process.arch}`)
}

function bunTargetFor(rustTarget) {
  const targets = {
    'x86_64-pc-windows-msvc': 'bun-windows-x64',
    'aarch64-apple-darwin': 'bun-darwin-arm64',
    'x86_64-apple-darwin': 'bun-darwin-x64',
    'x86_64-unknown-linux-gnu': 'bun-linux-x64',
    'aarch64-unknown-linux-gnu': 'bun-linux-arm64',
  }
  const value = targets[rustTarget]
  if (value === undefined) throw new Error(`Unsupported MCP build target: ${rustTarget}`)
  return value
}
