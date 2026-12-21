import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { PreferencesProvider } from '../../src/preferences/PreferencesProvider'
import '../../src/i18n'

const Wrapper = ({ children }: { children: ReactNode }) => (
  <MantineProvider env="test"><PreferencesProvider>{children}</PreferencesProvider></MantineProvider>
)
export const renderUi = (children: ReactNode) => render(children, { wrapper: Wrapper })
