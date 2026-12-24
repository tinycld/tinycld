import type { FileDrop, FileDropOptions } from '@tinycld/core/client/internal/lib/file-drop/types'

const NO_DROP: FileDrop = { isDragging: false, dropRef: () => {} }

/** A phone has no drag of files from outside the app. */
export const useFileDrop = (_options: FileDropOptions): FileDrop => NO_DROP
