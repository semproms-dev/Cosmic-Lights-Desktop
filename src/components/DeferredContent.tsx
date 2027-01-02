import { Suspense, useState, type ReactNode } from 'react'
import { Loader } from '@mantine/core'

/** Load on first use, then preserve state and ongoing operations across closes. */
export function DeferredContent({ opened, children }: { opened: boolean; children: ReactNode }) {
  const [hasOpened, setHasOpened] = useState(opened)
  if (opened && !hasOpened) setHasOpened(true)
  return opened || hasOpened ? <Suspense fallback={<Loader size="sm" />}>{children}</Suspense> : null
}
