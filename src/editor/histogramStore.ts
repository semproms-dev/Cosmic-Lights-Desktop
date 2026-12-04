import { useSyncExternalStore } from 'react'
import type { ColorHistogram } from './colorHistogram'

/**
 * Tiny external store for the live preview histogram.
 *
 * It deliberately lives outside {@link EditorState}: the canvas publishes a new
 * histogram several times per second while a slider is dragged, and putting
 * that in the main editor context made every panel, slider and nav bar re-render
 * at the same rate. With `useSyncExternalStore` only the histogram widget
 * subscribes, so the rest of the editor ignores these updates.
 */
let current: ColorHistogram | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): ColorHistogram | null {
  return current
}

/** Replaces the histogram shown by {@link useLiveHistogram}. */
export function publishHistogram(next: ColorHistogram | null): void {
  if (current === next) return
  current = next
  for (const listener of listeners) listener()
}

/** Reads the latest histogram published by the canvas renderer. */
export function useLiveHistogram(): ColorHistogram | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}
