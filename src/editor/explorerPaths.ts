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

/** True when `path` is `directory` itself or lives somewhere below it. */
export function isNestedPath(path: string, directory: string): boolean {
  return path === directory
    || path.startsWith(`${directory}/`)
    || path.startsWith(`${directory}\\`)
}

/**
 * Rewrites a path after `directory` has been renamed on disk, keeping the
 * descendant suffix intact. Paths outside the renamed directory are untouched.
 */
export function remapNestedPath(path: string, directory: string, renamed: string): string {
  if (path === directory) return renamed
  if (path.startsWith(`${directory}/`) || path.startsWith(`${directory}\\`)) {
    return `${renamed}${path.slice(directory.length)}`
  }
  return path
}
