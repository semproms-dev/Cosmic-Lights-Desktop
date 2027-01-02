import { useEffect, useState } from 'react'

interface ScrollEdges {
  atStart: boolean
  atEnd: boolean
}

/** Read actual positions, including manual scrolling and fractional/overscrolled offsets. */
export function useHorizontalScrollEdges(
  getViewport: () => HTMLElement | null,
  contentKey: string,
  enabled = true,
): ScrollEdges {
  const [edges, setEdges] = useState<ScrollEdges>({ atStart: true, atEnd: true })

  useEffect(() => {
    const viewport = enabled ? getViewport() : null
    const update = () => {
      const maximum = viewport ? Math.max(0, viewport.scrollWidth - viewport.clientWidth) : 0
      const position = viewport ? Math.max(0, Math.min(maximum, viewport.scrollLeft)) : 0
      // A one-pixel tolerance avoids keeping a button enabled due to rounding.
      const atStart = !viewport || viewport.clientWidth === 0 || position <= 1
      const atEnd = !viewport || viewport.clientWidth === 0 || maximum - position <= 1
      setEdges((current) => current.atStart === atStart && current.atEnd === atEnd
        ? current : { atStart, atEnd })
    }
    update()
    if (!viewport) return

    viewport.addEventListener('scroll', update, { passive: true })
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    if (viewport.firstElementChild) observer.observe(viewport.firstElementChild)

    return () => {
      viewport.removeEventListener('scroll', update)
      observer.disconnect()
    }
  }, [getViewport, contentKey, enabled])

  return edges
}
