import type { ReactNode } from 'react'
import { render } from '@testing-library/react'
import { MantineProvider } from '@mantine/core'
import { PreferencesProvider } from '../../src/preferences/PreferencesProvider'
import '../../src/i18n'

export const renderUi = (children: ReactNode) => render(
  <MantineProvider env="test"><PreferencesProvider>{children}</PreferencesProvider></MantineProvider>,
)
