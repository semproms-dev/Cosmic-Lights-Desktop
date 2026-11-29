import { isTauri } from '@tauri-apps/api/core'

/**
 * Linux desktop builds use WebKitGTK, where object selection is temporarily
 * disabled while its memory and inference bottlenecks are investigated.
 * Browser builds and Tauri builds on other operating systems keep the feature.
 */
export function isLinuxTauri(): boolean {
  if (!isTauri() || typeof navigator === 'undefined') return false
  return /linux/i.test(`${navigator.platform} ${navigator.userAgent}`)
}
