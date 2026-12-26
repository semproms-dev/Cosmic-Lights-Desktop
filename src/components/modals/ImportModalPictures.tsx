import { Button, Modal } from '@mantine/core'
import { useTranslation } from 'react-i18next'


export function ImportModalPictures({
  opened,
  onClose,
}: {
  opened: boolean
  onClose: () => void
}) {
    const { t } = useTranslation(['common'])

  
    const searchDevices = () => {
        
    }
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t('importModalPictures.title')}
      centered
      size={400}
      radius="md"
    >
        <Button color='gray'>Buscar dispositivos</Button>
    </Modal>
  )
}
