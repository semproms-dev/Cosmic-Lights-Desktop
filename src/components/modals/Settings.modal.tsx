import { Tabs } from '@mantine/core'
import { General } from './screen/General.screen.modal'
import { Language } from './screen/Language.screen.modal'
import { Accessibility } from './screen/Accessibility.screen.modal'
import classes from './Settings.modal.module.css'

export function SettingsModal() {
  return (
    <Tabs defaultValue="general" orientation="vertical" variant="pills" className={classes.tabs}>
      <Tabs.List className={classes.list}>
        <Tabs.Tab value="general">General</Tabs.Tab>
        <Tabs.Tab value="language">Idioma</Tabs.Tab>
        <Tabs.Tab value="accessibility">Accesibilidad</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="general" className={classes.panel}>
        <General />
      </Tabs.Panel>
      <Tabs.Panel value="language" className={classes.panel}>
        <Language />
      </Tabs.Panel>
      <Tabs.Panel value="accessibility" className={classes.panel}>
        <Accessibility />
      </Tabs.Panel>
    </Tabs>
  )
}
