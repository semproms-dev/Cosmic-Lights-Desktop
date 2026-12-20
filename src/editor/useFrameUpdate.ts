import { useEffect, useRef } from 'react'

/** Keep the latest pointer value, publish once per frame, flush before commit. */
export function useFrameUpdate<T>(apply: (value: T) => void, identity?: unknown) {
  const latest = useRef(apply)
  latest.current = apply
  const pending = useRef<{ value: T } | null>(null)
  const frame = useRef<number | null>(null)
  const cancel = () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current)
    frame.current = null
    pending.current = null
  }
  useEffect(() => cancel, [identity])
  const flush = () => {
    const next = pending.current
    cancel()
    if (next !== null) latest.current(next.value)
  }
  const queue = (value: T) => {
    pending.current = { value }
    if (frame.current === null) frame.current = requestAnimationFrame(flush)
  }
  return { queue, flush, cancel }
}
