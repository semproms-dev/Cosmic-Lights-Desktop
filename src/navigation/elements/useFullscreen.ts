import { useCallback, useEffect, useState } from 'react'
import { useFullscreenDocument } from '@mantine/hooks'
import { isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'

import { logger } from '../../logger'

export interface FullscreenControl {
  fullscreen: boolean
  toggle: () => void
}

/**
 * Toggles the application window between fullscreen and windowed.
 *
 * On the desktop build this drives the native Tauri window, because the
 * Fullscreen API inside a WebKitGTK webview does not resize the window on its
 * own. In a plain browser (the Vite dev server) it falls back to Mantine's
 * document fullscreen.
 */
export function useFullscreen(): FullscreenControl {
  const native = isTauri()
  const documentFullscreen = useFullscreenDocument()
  const [nativeFullscreen, setNativeFullscreen] = useState(false)

  useEffect(() => {
    if (!native) return

    const window = getCurrentWindow()
    let disposed = false
    let unlisten: (() => void) | undefined

    const sync = async () => {
      try {
        const value = await window.isFullscreen()
        if (!disposed) setNativeFullscreen(value)
      } catch (error) {
        logger.error('useFullscreen: could not read the window state', error)
      }
    }

    void sync()
    window
      .onResized(() => {
        void sync()
      })
      .then((release) => {
        if (disposed) release()
        else unlisten = release
      })
      .catch((error) => {
        logger.error('useFullscreen: could not listen for window resizes', error)
      })

    return () => {
      disposed = true
      unlisten?.()
    }
  }, [native])

  const toggle = useCallback(() => {
    if (!native) {
      void documentFullscreen.toggle()
      return
    }

    const window = getCurrentWindow()
    void (async () => {
      try {
        const next = !(await window.isFullscreen())
        await window.setFullscreen(next)
        setNativeFullscreen(next)
      } catch (error) {
        logger.error('useFullscreen: could not toggle fullscreen', error)
      }
    })()
  }, [documentFullscreen, native])

  return {
    fullscreen: native ? nativeFullscreen : documentFullscreen.fullscreen,
    toggle,
  }
}
