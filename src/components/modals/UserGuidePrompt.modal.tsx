import { lazy, Suspense, useState } from 'react'
import { Button, Group, Modal, Stack, Text } from '@mantine/core'
import { useTranslation } from 'react-i18next'

const UserGuideModal = lazy(async () => {
  const module = await import('./UserGuide.modal')
  return { default: module.UserGuideModal }
})

/** Set the first time the guide prompt is answered, so it never nags again. */
const PROMPT_SEEN_KEY = 'cosmiclights.userGuidePromptSeen'

function promptSeen(): boolean {
  try {
    return localStorage.getItem(PROMPT_SEEN_KEY) !== null
  } catch {
    // If storage is unavailable, do not repeat the prompt on every launch.
    return true
  }
}

function rememberPromptSeen() {
  try {
    localStorage.setItem(PROMPT_SEEN_KEY, '1')
  } catch {
    // The prompt stays dismissed for the rest of this session.
  }
}

/**
 * One-time welcome message that suggests the user guide on the very first
 * launch. It opens the guide in place, before the editor is available.
 */
export function UserGuidePromptModal() {
  const { t } = useTranslation(['common'])
  const [opened, setOpened] = useState(() => !promptSeen())
  const [guideOpened, setGuideOpened] = useState(false)

  const dismiss = () => {
    rememberPromptSeen()
    setOpened(false)
  }

  const openGuide = () => {
    rememberPromptSeen()
    setOpened(false)
    setGuideOpened(true)
  }

  return (
    <>
      <Modal
        opened={opened}
        onClose={dismiss}
        title={t('firstRunGuide.title')}
        centered
        size="md"
        radius="md"
      >
        <Stack gap="lg">
          <Text>{t('firstRunGuide.description')}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={dismiss}>
              {t('firstRunGuide.dismiss')}
            </Button>
            <Button onClick={openGuide}>{t('firstRunGuide.open')}</Button>
          </Group>
        </Stack>
      </Modal>
      {guideOpened && (
        <Suspense fallback={null}>
          <UserGuideModal opened={guideOpened} onClose={() => setGuideOpened(false)} />
        </Suspense>
      )}
    </>
  )
}
