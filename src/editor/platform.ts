import { isTauri } from '@tauri-apps/api/core'

/**
 * Linux desktop builds use WebKitGTK. Their object masks use the low-memory
 * crop-guided U²-Netp path; other builds use the promptable SAM path.
 */
export function isLinuxTauri(): boolean {
  if (!isTauri() || typeof navigator === 'undefined') return false
  return /linux/i.test(`${navigator.platform} ${navigator.userAgent}`)
}
