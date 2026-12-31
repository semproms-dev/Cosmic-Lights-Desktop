import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../components/window/ConfirmDialog'
import { useEditor, useView } from './editorContext'
import { IDENTITY_VIEW } from './crop'

/** Shared by the toolbar, keyboard shortcut and photo menu; independent of Canvas mounting. */
export function ImageResetDialog() {
  const { t } = useTranslation(['common'])
  const { resetDialogOpen, closeResetDialog, resetImage, image } = useEditor()
  const { setView } = useView()
  return <ConfirmDialog
    opened={resetDialogOpen && image !== null}
    onClose={closeResetDialog}
    onConfirm={() => { resetImage(); setView(IDENTITY_VIEW) }}
    title={t('confirm.resetTitle')}
    message={t('confirm.resetMessage')}
    confirmLabel={t('confirm.reset')}
    cancelLabel={t('confirm.cancel')}
    confirmColor="red"
  />
}
