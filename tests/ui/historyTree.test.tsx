import { useReducer } from 'react'
import { fireEvent, screen, within } from '@testing-library/react'
import { expect, test } from 'vitest'
import { EditorContext, type EditorState } from '../../src/editor/editorContext'
import { activeHistoryEntry, initHistory, undoable } from '../../src/editor/editorHistory'
import { planHistoryMerge } from '../../src/editor/historyMerge'
import { editorReducer } from '../../src/editor/editorReducer'
import type { LoadedImage } from '../../src/editor/image'
import { HistoryPanel } from '../../src/navigation/panels/HistoryPanel'
import { state } from '../state'
import { renderUi } from './render'

const reduce = undoable(editorReducer)
function initialHistory(conflict = false) {
  let history = initHistory({ ...state(), image: { width: 100, height: 100 } as LoadedImage })
  history = reduce(history, { type: 'SET', key: 'exposure', value: 10 })
  history = reduce(history, { type: 'COMMIT' })
  history = reduce(history, { type: 'ROTATE_CW' })
  history = reduce(history, { type: 'COMMIT' })
  if (conflict) {
    history = reduce(history, { type: 'SET', key: 'exposure', value: 20 })
    history = reduce(history, { type: 'COMMIT' })
    history = reduce(history, { type: 'UNDO' })
  }
  history = reduce(history, { type: 'UNDO' })
  history = reduce(history, { type: 'SET', key: 'exposure', value: 30 })
  return reduce(history, { type: 'COMMIT' })
}
function Harness({ conflict = false }: { conflict?: boolean }) {
  const [history, dispatch] = useReducer(reduce, null, () => initialHistory(conflict))
  const value = {
    image: history.present.image,
    canMergeHistory: true,
    canCreateHistoryBranch: true,
    createHistoryBranch: (sourceBranchId, entryId) => dispatch({ type: 'CREATE_HISTORY_BRANCH', sourceBranchId, entryId }),
    previewHistoryMerge: (id) => planHistoryMerge(history, id),
    mergeHistoryBranch: (plan, resolutions) => dispatch({ type: 'MERGE_HISTORY_BRANCH',
      sourceBranchId: plan.sourceBranchId, targetEntryId: plan.targetEntryId, sourceEntryId: plan.sourceEntryId, resolutions }),
    historyEntries: history.entries,
    historyBranches: history.branches,
    activeHistoryBranchId: history.activeBranchId,
    activeHistoryId: activeHistoryEntry(history).id,
    switchHistoryBranch: (id: string) => dispatch({ type: 'SWITCH_HISTORY_BRANCH', id }),
    jumpToHistoryNode: (id: string, entryId: string) => dispatch({ type: 'SWITCH_HISTORY_BRANCH', id, entryId }),
    deleteHistoryEntry: (id: string) => dispatch({ type: 'DELETE_HISTORY_ENTRY', id }),
    renameHistoryBranch: (id, name) => dispatch({ type: 'RENAME_HISTORY_BRANCH', id, name }),
    deleteHistoryBranch: (id) => dispatch({ type: 'DELETE_HISTORY_BRANCH', id }),
  } as EditorState
  return <EditorContext value={value}>
    <HistoryPanel />
    <output data-testid="exposure">{history.present.adjustments.exposure}</output>
    <output data-testid="rotation">{history.present.orientation.quarterTurns}</output>
  </EditorContext>
}

test('renders shared steps once, colored connections and a single active step', () => {
  renderUi(<Harness />)
  const tree = screen.getByRole('list', { name: 'Árbol de cambios' })
  expect(within(tree).getAllByRole('listitem')).toHaveLength(4)
  expect(screen.getByTestId('history-connections').querySelectorAll('path')).toHaveLength(3)
  expect(screen.getByTestId('history-connections').querySelectorAll('circle')).toHaveLength(4)
  expect(tree.querySelectorAll('[aria-current="step"]')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Variante 2', pressed: true })).toBeInTheDocument()
})

test('clicking another branch node restores that exact edit and keeps the previous branch', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Girada 90° a la derecha · Variante 1' }))
  expect(screen.getByTestId('rotation')).toHaveTextContent('1')
  expect(screen.getByTestId('exposure')).toHaveTextContent('10')
  expect(screen.getByRole('button', { name: 'Variante 1', pressed: true })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Variante 2', pressed: false }))
  expect(screen.getByTestId('rotation')).toHaveTextContent('0')
  expect(screen.getByTestId('exposure')).toHaveTextContent('30')
})

test('branch selection restores its cursor, showing its remaining redo step', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Variante 1', pressed: false }))
  expect(screen.getByTestId('rotation')).toHaveTextContent('0')
  expect(screen.getByTestId('exposure')).toHaveTextContent('10')
  expect(screen.getByText('Pendiente de rehacer')).toBeInTheDocument()
})


test('compatible merge is applied from the dialog and draws the source connection', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Fusionar variantes' }))
  fireEvent.click(screen.getByRole('combobox', { name: 'Variante de origen (último paso)' }))
  fireEvent.click(screen.getByRole('option', { name: 'Variante 1' }))
  expect(screen.getByText('Los cambios son compatibles. Se combinarán automáticamente.')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Aplicar fusión' }))
  expect(screen.getByTestId('exposure')).toHaveTextContent('30')
  expect(screen.getByTestId('rotation')).toHaveTextContent('1')
  expect(screen.getByTestId('history-connections').querySelectorAll('[data-merge]')).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Fusión de variante 1 · Variante 2' })).toHaveAttribute('aria-current', 'step')
})

test('conflicting merge waits for a choice and displays both values', () => {
  renderUi(<Harness conflict />)
  fireEvent.click(screen.getByRole('button', { name: 'Fusionar variantes' }))
  fireEvent.click(screen.getByRole('combobox', { name: 'Variante de origen (último paso)' }))
  fireEvent.click(screen.getByRole('option', { name: 'Variante 1' }))
  const apply = screen.getByRole('button', { name: 'Aplicar fusión' })
  expect(apply).toBeDisabled()
  const group = screen.getByRole('radiogroup', { name: 'Exposición' })
  expect(within(group).getByText('Exposición +30')).toBeInTheDocument()
  expect(within(group).getByText('Exposición +20')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('radio', { name: 'Usar el valor del origen' }))
  expect(apply).toBeEnabled()
  fireEvent.click(apply)
  expect(screen.getByTestId('exposure')).toHaveTextContent('20')
})


test('renames from the branch menu and uses the name in the tree and merge selector', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 1' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Renombrar variante' }))
  const name = screen.getByRole('textbox', { name: 'Nombre de la variante' })
  fireEvent.change(name, { target: { value: '  Cielo suave  ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Guardar nombre' }))
  expect(screen.getByRole('button', { name: 'Cielo suave', pressed: false })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Girada 90° a la derecha · Cielo suave' })).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Fusionar variantes' }))
  fireEvent.click(screen.getByRole('combobox', { name: 'Variante de origen (último paso)' }))
  expect(screen.getByRole('option', { name: 'Cielo suave' })).toBeInTheDocument()
})

test('active branch deletion is confirmed, restores another cursor and protects the last branch', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 2' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar variante' }))
  expect(screen.getByText('Se eliminará «Variante 2» y sus pasos exclusivos. Los pasos compartidos y las fusiones ya aplicadas se conservarán. Esta acción no se puede deshacer.', { exact: false })).toBeInTheDocument()
  expect(screen.getByTestId('exposure')).toHaveTextContent('30')
  fireEvent.click(screen.getByRole('button', { name: 'Eliminar variante' }))
  expect(screen.getByTestId('exposure')).toHaveTextContent('10')
  expect(screen.queryByRole('button', { name: 'Variante 2' })).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 1' }))
  expect(screen.getByRole('menuitem', { name: 'Eliminar variante' })).toBeDisabled()
})

test('cancelling branch deletion leaves the active image and both variants in place', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Opciones de Variante 2' }))
  fireEvent.click(screen.getByRole('menuitem', { name: 'Eliminar variante' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }))
  expect(screen.getByTestId('exposure')).toHaveTextContent('30')
  expect(screen.getByRole('button', { name: 'Variante 2', pressed: true })).toBeInTheDocument()
})


test('creates a new branch directly from an inactive step without an adjustment or extra graph node', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Crear variante desde Girada 90° a la derecha · Variante 1' }))
  expect(screen.getByRole('button', { name: 'Variante 3', pressed: true })).toBeInTheDocument()
  expect(screen.getByTestId('exposure')).toHaveTextContent('10')
  expect(screen.getByTestId('rotation')).toHaveTextContent('1')
  expect(screen.getByRole('list', { name: 'Árbol de cambios' }).querySelectorAll('[role="listitem"]')).toHaveLength(4)
  fireEvent.click(screen.getByRole('button', { name: 'Variante 1', pressed: false }))
  expect(screen.getByTestId('rotation')).toHaveTextContent('0')
  expect(screen.getByText('Pendiente de rehacer')).toBeInTheDocument()
})

test('creates a new variant from the initial image', () => {
  renderUi(<Harness />)
  fireEvent.click(screen.getByRole('button', { name: 'Crear variante desde Imagen cargada · Variante 2' }))
  expect(screen.getByRole('button', { name: 'Variante 3', pressed: true })).toBeInTheDocument()
  expect(screen.getByTestId('exposure')).toHaveTextContent('0')
  expect(screen.getByTestId('rotation')).toHaveTextContent('0')
})
