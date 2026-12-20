import { useEffect, useRef, useState } from 'react'
import { useDirection } from '@mantine/core'
import { useReducedMotion } from '@mantine/hooks'
import { usePreferences } from '../preferences/PreferencesProvider'
import {
  ContextMenuCtx,
  ContextMenuPortal,
  ContextMenuSettingsCtx,
  type ContextMenuPortalProps,
  type ContextMenuProviderProps,
  type ShowContextMenuFunction,
} from 'mantine-contextmenu'

const EXIT_MS = 120

export function ContextMenuProvider({
  children, zIndex = 9999, shadow = 'sm', borderRadius = 'xs',
  submenuDelay = 500, repositionOnRepeat = false,
  ...defaults
}: ContextMenuProviderProps) {
  const { dir } = useDirection()
  const { preferences } = usePreferences()
  const systemReduceMotion = useReducedMotion()
  const reduceMotion = preferences.reduceMotion || systemReduceMotion
  const [menu, setMenu] = useState<Omit<ContextMenuPortalProps, 'onHide' | 'dir'> | null>(null)
  const [closing, setClosing] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const generation = useRef(0)
  const [instance, setInstance] = useState(0)

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current)
  }, [])

  // A preference change also cancels a close animation already in flight.
  useEffect(() => {
    if (!reduceMotion || !closing) return
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    setMenu(null)
    setClosing(false)
  }, [reduceMotion, closing])

  const hideContextMenu = () => {
    if (menu === null) return
    if (reduceMotion) {
      if (timer.current !== null) clearTimeout(timer.current)
      timer.current = null
      setMenu(null)
      setClosing(false)
      return
    }
    if (timer.current !== null) return
    setClosing(true)
    const current = generation.current
    timer.current = setTimeout(() => {
      if (current !== generation.current) return
      timer.current = null
      setMenu(null)
      setClosing(false)
    }, EXIT_MS)
  }

  const showContextMenu: ShowContextMenuFunction = (content, options) => event => {
    event.preventDefault()
    event.stopPropagation()
    const point = 'touches' in event ? event.touches.item(0) : event
    if (!point) return
    if (timer.current !== null) clearTimeout(timer.current)
    timer.current = null
    generation.current += 1
    setInstance(generation.current)
    setClosing(false)
    setMenu({ ...defaults, zIndex, ...options, x: point.clientX, y: point.clientY, content })
  }

  return (
    <ContextMenuSettingsCtx.Provider value={{ shadow, borderRadius, submenuDelay, repositionOnRepeat }}>
      <ContextMenuCtx.Provider value={{ showContextMenu, hideContextMenu, isContextMenuVisible: menu !== null }}>
        {children}
        {menu && (
          <ContextMenuPortal
            key={instance}
            {...menu}
            dir={dir}
            onHide={hideContextMenu}
            className={[menu.className, closing && 'context-menu-closing'].filter(Boolean).join(' ')}
          />
        )}
      </ContextMenuCtx.Provider>
    </ContextMenuSettingsCtx.Provider>
  )
}
