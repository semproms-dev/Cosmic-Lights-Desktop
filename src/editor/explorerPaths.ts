/**
 * Directories the explorer must never list.
 *
 * On Unix the filesystem root is not a useful photo library and gives access
 * to pseudo-filesystems (`/proc`, `/sys`, `/dev`, `/run`) whose enumeration can
 * stall the app. Windows drive roots (`C:\`) remain browsable.
 */
const UNSAFE_UNIX_DIRS = ['/proc', '/sys', '/dev', '/run']

export function isBrowsableDirectory(path: string): boolean {
  const clean = path.trim().replace(/[\\/]+$/, '')
  // Unix root (`/`) and bare root of the current Windows drive (`\`).
  if (clean === '' || clean === '/') return false
  if (!clean.startsWith('/')) return true
  return !UNSAFE_UNIX_DIRS.some((dir) => clean === dir || clean.startsWith(`${dir}/`))
}
