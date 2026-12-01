import type { TFunction } from 'i18next'
import type { HistoryChange } from './historyDiff'

/**
 * Resolves a {@link HistoryChange} against the active locale.
 *
 * The diff never stores translated text: it stores `labelKey` plus the
 * translation keys of the thing that changed (`subjectKey`/`controlKey`). This
 * helper is the single place that turns that contract into a string, so the
 * History panel, tooltips and any future consumer render the same wording.
 */
export function formatHistoryChange(change: HistoryChange, t: TFunction): string {
  // Sliders with sub-controls (grading wheels) read better as
  // "Hue · Shadows"; geometry reads better the other way round, as
  // "Perspective · Vertical axis".
  const order =
    change.kind === 'geometry'
      ? [change.subjectKey, change.controlKey]
      : [change.controlKey, change.subjectKey]
  const subject = order
    .filter((key): key is string => key !== undefined)
    .map((key) => t(key))
    .join(' · ')

  const params: Record<string, string | number> = { ...change.labelParams }
  if (change.labelKey === 'history.cropRatio' && typeof params.ratio === 'string') {
    params.ratio = formatCropRatio(params.ratio, t)
  }

  return t(change.labelKey, subject === '' ? params : { ...params, subject })
}

/** `Original`/`Free` have translations; `1:1`, `16:9`… are shown verbatim. */
function formatCropRatio(ratio: string, t: TFunction): string {
  const key = `crop.${ratio.toLowerCase()}`
  const translated = t(key)
  return translated === key ? ratio : translated
}
