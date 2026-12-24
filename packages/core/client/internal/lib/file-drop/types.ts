import type { ViewInstance } from 'react-native'

// In a file of its own: `use-file-drop` has a file for native, so the two cannot import each other

export interface FileDropOptions {
    /** Gets the files of a drop, never an empty list. */
    onFiles: (files: File[]) => void
    isEnabled: boolean
}

export interface FileDrop {
    /** True while the pointer holds files over the target, and the target is enabled. */
    isDragging: boolean
    /** The `ref` of the `View` that is the target. */
    dropRef: (view: ViewInstance | null) => void
}
