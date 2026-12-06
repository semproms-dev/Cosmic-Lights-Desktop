import { useMemo, useState } from 'react'
import {
  IconChevronDown,
  IconFolder,
  IconPencil,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react'
import {
  ActionIcon,
  Box,
  Button,
  Collapse,
  Group,
  Image,
  Modal,
  Stack,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '../../components/window/ConfirmDialog'
import { useEditor } from '../../editor/editorContext'
import type { ImageState } from '../../editor/image'
import { BUILTIN_PRESETS, groupPresets, type Preset, type PresetKind } from '../../editor/presets'
import {
  developChanges,
  presetFromDevelop,
  useUserPresets,
} from '../../editor/userPresets'
import { usePresetThumbnails } from '../../editor/usePresetThumbnails'

type NameDialog = { mode: 'save' | 'rename'; id?: string }

/**
 * Panel de presets: recetas de revelado repartidas en carpetas plegables por
 * familia (estilo, color, blanco y negro, luz y cine), cada una previsualizada
 * sobre la foto abierta. Las recetas del usuario viven en su propia carpeta y
 * se guardan en `localStorage`.
 *
 * Aplicar un preset **reemplaza** el revelado global — los sliders que no nombra
 * vuelven a su valor por defecto — para que el resultado sea exactamente el de
 * la miniatura, venga uno del estado que venga. El recorte, la orientación y las
 * máscaras no se tocan: son trabajo sobre *esta* foto, no parte de la receta.
 */
export function Presets() {
  const { t } = useTranslation()
  const { image, adjustments, curves, applyPreset, commit } = useEditor()
  const {
    ready: presetsReady,
    presets: userPresets,
    addPreset,
    renamePreset,
    deletePreset,
  } = useUserPresets()

  // El hook de miniaturas depende de esta referencia: sin `useMemo`, cada render
  // del panel relanzaría los doce revelados fuera de pantalla.
  const catalog = useMemo(() => [...BUILTIN_PRESETS, ...userPresets], [userPresets])
  const groups = useMemo(() => groupPresets(catalog), [catalog])
  const thumbnails = usePresetThumbnails(catalog, image)

  const [collapsed, setCollapsed] = useState<Set<PresetKind>>(new Set())
  // Solo se guardan las diferencias respecto a los defaults; una receta vacía
  // no tendría aspecto propio y ensuciaría la carpeta del usuario.
  const changes = useMemo(() => developChanges(adjustments, curves), [adjustments, curves])
  const hasChanges = Object.keys(changes.adjustments).length > 0
    || Object.keys(changes.curves).length > 0

  // Resaltado puramente visual, emparejado con la foto a la que se aplicó:
  // abrir otra imagen resetea los ajustes (`SET_IMAGE`), así que arrastrar el
  // resaltado a la foto nueva señalaría un preset que ya no está puesto.
  // Deshacer sí lo deja desfasado; es el precio de no meterlo en el historial.
  const [applied, setApplied] = useState<{ source: ImageState; id: string } | null>(null)
  const appliedId = applied !== null && applied.source === image ? applied.id : null

  const [dialog, setDialog] = useState<NameDialog | null>(null)
  const [draftName, setDraftName] = useState('')
  const [pendingDelete, setPendingDelete] = useState<Preset | null>(null)
  const nameTrimmed = draftName.trim()

  const disabled = image === null

  const toggle = (group: PresetKind): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (next.has(group)) next.delete(group)
      else next.add(group)
      return next
    })
  }

  const apply = (preset: Preset): void => {
    if (disabled) return
    applyPreset(preset)
    setApplied({ source: image, id: preset.id })
    // Un preset entero es un paso de deshacer, no doce.
    commit()
  }

  const openSave = (): void => {
    setDraftName('')
    setDialog({ mode: 'save' })
  }

  const openRename = (preset: Preset): void => {
    setDraftName(preset.name)
    setDialog({ mode: 'rename', id: preset.id })
  }

  const confirmName = (): void => {
    if (nameTrimmed === '' || dialog === null) return
    if (dialog.mode === 'save') {
      // Se captura al confirmar, no al abrir: los sliders pueden haber cambiado
      // mientras el diálogo estaba abierto.
      addPreset(presetFromDevelop(nameTrimmed, adjustments, curves))
      setCollapsed((current) => {
        const next = new Set(current)
        next.delete('user')
        return next
      })
    } else if (dialog.id !== undefined) {
      renamePreset(dialog.id, nameTrimmed)
    }
    setDialog(null)
  }

  const confirmDelete = (): void => {
    if (pendingDelete === null) return
    deletePreset(pendingDelete.id)
    setApplied((current) => current?.id === pendingDelete.id ? null : current)
    setPendingDelete(null)
  }

  return (
    <Stack gap="sm" p="xs">
      <Group justify="space-between" gap="xs" wrap="nowrap">
        <Text fw={700} size="md">{t('presets.title')}</Text>
        <Button
          size="xs"
          variant="light"
          leftSection={<IconPlus size={14} />}
          disabled={!presetsReady || !hasChanges}
          onClick={openSave}
        >
          {t('presets.save')}
        </Button>
      </Group>
      {!disabled && !hasChanges && (
        <Text size="xs" c="dimmed">{t('presets.noChanges')}</Text>
      )}
      {disabled && <Text size="xs" c="dimmed">{t('presets.empty')}</Text>}

      {[...groups].map(([group, presets]) => (
        <Stack key={group} gap={6}>
          <UnstyledButton
            onClick={() => toggle(group)}
            // La carpeta es un disclosure: sin esto, un lector de pantalla
            // anuncia un botón sin decir si lo que hay debajo está abierto.
            aria-expanded={!collapsed.has(group)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '8px 10px',
              borderRadius: 'var(--mantine-radius-md)',
              background: 'light-dark(var(--mantine-color-gray-2), var(--mantine-color-dark-6))',
            }}
          >
            <IconFolder size="1rem" stroke={1.5} />
            <Text size="sm" fw={600} tt="uppercase" style={{ flex: 1 }}>
              {t(`presets.kind.${group}`)}
            </Text>
            <Text size="xs" c="dimmed">{presets.length}</Text>
            <IconChevronDown
              size="0.875rem"
              stroke={1.5}
              style={{
                transform: collapsed.has(group) ? 'rotate(-90deg)' : 'none',
                transition: 'transform 150ms ease',
              }}
            />
          </UnstyledButton>

          <Collapse expanded={!collapsed.has(group)}>
            <Stack gap={6} pl={6}>
              {presets.map((preset) => (
                <Group
                  key={preset.id}
                  gap={4}
                  wrap="nowrap"
                  style={{
                    padding: 2,
                    borderRadius: 'var(--mantine-radius-md)',
                    outline: preset.id === appliedId
                      ? '1px solid var(--mantine-primary-color-filled)'
                      : '1px solid transparent',
                    opacity: disabled ? 0.4 : 1,
                  }}
                >
                  <UnstyledButton
                    disabled={disabled}
                    onClick={() => apply(preset)}
                    aria-label={t('presets.apply', { name: preset.name })}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: 6,
                      borderRadius: 'var(--mantine-radius-md)',
                      background: 'light-dark(var(--mantine-color-gray-1), var(--mantine-color-dark-7))',
                      cursor: disabled ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {/* Caja fija con `cover`: retratos y apaisados dan filas de la
                        misma altura sin deformar la foto. */}
                    <Box w={72} h={48} style={{ borderRadius: 6, overflow: 'hidden', flexShrink: 0, background: 'light-dark(var(--mantine-color-gray-3), var(--mantine-color-dark-5))' }}>
                      {thumbnails.has(preset.id) && (
                        <Image src={thumbnails.get(preset.id)} w={72} h={48} fit="cover" alt="" />
                      )}
                    </Box>
                    {/* La familia ya la dice la carpeta que contiene la fila, así
                        que el nombre se queda solo. */}
                    <Text size="sm" fw={600} truncate style={{ minWidth: 0 }}>{preset.name}</Text>
                  </UnstyledButton>
                  {preset.kind === 'user' && (
                    <>
                      <Tooltip label={t('presets.rename')} withArrow>
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          aria-label={t('presets.rename')}
                          onClick={() => openRename(preset)}
                        >
                          <IconPencil size={14} />
                        </ActionIcon>
                      </Tooltip>
                      <Tooltip label={t('presets.delete')} withArrow>
                        <ActionIcon
                          size="xs"
                          variant="subtle"
                          color="red"
                          aria-label={t('presets.delete')}
                          onClick={() => setPendingDelete(preset)}
                        >
                          <IconTrash size={14} />
                        </ActionIcon>
                      </Tooltip>
                    </>
                  )}
                </Group>
              ))}
            </Stack>
          </Collapse>
        </Stack>
      ))}

      <Modal
        opened={dialog !== null}
        onClose={() => setDialog(null)}
        title={dialog?.mode === 'rename' ? t('presets.renameTitle') : t('presets.saveTitle')}
        centered
        size="sm"
      >
        <TextInput
          autoFocus
          label={t('presets.name')}
          placeholder={t('presets.namePlaceholder')}
          value={draftName}
          onChange={(event) => setDraftName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              confirmName()
            }
          }}
        />
        {draftName !== '' && nameTrimmed === '' && (
          <Text size="xs" c="red" mt={4}>{t('presets.emptyName')}</Text>
        )}
        <Group mt="xl" justify="flex-end">
          <Button variant="default" onClick={() => setDialog(null)}>
            {t('confirm.cancel')}
          </Button>
          <Button disabled={nameTrimmed === ''} onClick={confirmName}>
            {dialog?.mode === 'rename' ? t('presets.rename') : t('presets.save')}
          </Button>
        </Group>
      </Modal>

      <ConfirmDialog
        opened={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        onConfirm={confirmDelete}
        title={t('presets.deleteTitle')}
        message={t('presets.deleteMessage', { name: pendingDelete?.name ?? '' })}
        confirmLabel={t('presets.delete')}
        confirmColor="red"
      />
    </Stack>
  )
}
