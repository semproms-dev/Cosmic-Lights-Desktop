export const TRASH_CARD_HEIGHT = 320
export const TRASH_CARD_MIN_WIDTH = 190
export const TRASH_GRID_GAP = 12
const OVERSCAN_ROWS = 1

/** A bounded row window; the full scroll height does not require full DOM. */
export function trashGridWindow(count: number, width: number, height: number, scrollTop: number, cardHeight = TRASH_CARD_HEIGHT) {
  const columns = Math.max(1, Math.floor((width + TRASH_GRID_GAP) / (TRASH_CARD_MIN_WIDTH + TRASH_GRID_GAP)))
  const rows = Math.ceil(count / columns)
  const step = cardHeight + TRASH_GRID_GAP
  const totalHeight = Math.max(0, rows * step - TRASH_GRID_GAP)
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, totalHeight - height))
  const startRow = Math.max(0, Math.floor(top / step) - OVERSCAN_ROWS)
  const endRow = Math.min(rows, Math.ceil((top + height) / step) + OVERSCAN_ROWS)
  return {
    columns, totalHeight, scrollTop: top,
    offset: startRow * step, start: startRow * columns, end: Math.min(count, endRow * columns),
  }
}
