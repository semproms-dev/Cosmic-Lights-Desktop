import { useState } from 'react'
import { Image, Modal, Paper, UnstyledButton } from '@mantine/core'
import { useTranslation } from 'react-i18next'
import classes from './UserGuideImage.component.module.css'

export function UserGuideImage({ src, alt }: { src: string; alt: string }) {
  const { t } = useTranslation(['common'])
  const [opened, setOpened] = useState(false)

  return (
    <>
      <UnstyledButton
        type="button"
        className={classes.trigger}
        onClick={() => setOpened(true)}
        aria-label={t('userGuide.enlargeImage', { alt })}
      >
        <Paper className={classes.imageFrame} withBorder radius="md" p="sm" shadow="xs">
          <Image className={classes.image} src={src} alt={alt} fit="contain" loading="lazy" />
        </Paper>
      </UnstyledButton>
      <Modal
        opened={opened}
        onClose={() => setOpened(false)}
        title={alt}
        centered
        size="90%"
        radius="md"
        overlayProps={{ backgroundOpacity: 0.7, blur: 4 }}
      >
        <Image className={classes.modalImage} src={src} alt={alt} fit="contain" radius="md" />
      </Modal>
    </>
  )
}
