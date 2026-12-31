import type { TFunction } from 'i18next'
import type { HistoryBranch } from './editorHistory'

export const historyBranchLabel = (branch: Pick<HistoryBranch, 'name' | 'number'>, t: TFunction): string =>
  branch.name ?? t('history.variant', { number: branch.number })
