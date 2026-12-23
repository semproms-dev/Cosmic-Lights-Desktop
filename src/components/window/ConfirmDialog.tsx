import { Button, Group, Modal, Text, type ModalProps } from '@mantine/core'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

export interface ConfirmDialogProps extends Pick<ModalProps, 'centered' | 'size'> {
  opened: boolean
  onClose: () => void
  onConfirm: () => void
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  confirmColor?: string
  children?: ReactNode
  loading?: boolean
}

export function ConfirmDialog({
  opened,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel,
  cancelLabel,
  confirmColor,
  children,
  loading = false,
  centered = true,
  size = 'sm',
}: ConfirmDialogProps) {
  const { t } = useTranslation(['common'])
  const confirmText = confirmLabel ?? t('confirm.confirm')
  const cancelText = cancelLabel ?? t('confirm.cancel')

  return (
    <Modal opened={opened} onClose={onClose} title={title} centered={centered} size={size}>
      <Text style={{ whiteSpace: 'pre-line' }}>{message}</Text>
      {children}
      <Group mt="xl" justify="flex-end">
        <Button variant="default" onClick={onClose} disabled={loading}>
          {cancelText}
        </Button>
        <Button color={confirmColor} onClick={onConfirm} loading={loading}>
          {confirmText}
        </Button>
      </Group>
    </Modal>
  )
}
