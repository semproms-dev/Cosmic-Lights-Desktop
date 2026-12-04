/** Fired after a directory has been renamed on disk. */
export const FOLDER_RENAMED_EVENT = 'cosmiclights.folderRenamed'

export interface FolderRenamedDetail {
  previousPath: string
  nextPath: string
}

/**
 * Tells every path-keyed store (photo library, edited flags, ratings) to move
 * its values from the old directory prefix to the new one.
 */
export function notifyFolderRenamed(detail: FolderRenamedDetail): void {
  window.dispatchEvent(new CustomEvent<FolderRenamedDetail>(FOLDER_RENAMED_EVENT, { detail }))
}
