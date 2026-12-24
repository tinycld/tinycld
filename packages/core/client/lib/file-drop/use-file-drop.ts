import {
    addDropTarget,
    type DroppedFiles,
} from '@tinycld/core/client/internal/lib/file-drop/file-drop-controller'
import type { FileDrop, FileDropOptions } from '@tinycld/core/client/internal/lib/file-drop/types'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import { useCallback, useRef, useState } from 'react'
import type { ViewInstance } from 'react-native'

/**
 * Makes a `View` a target for files from the computer of the user. `DropZone` does it with an overlay. On native nothing
 * comes. **A drop needs a pointer, so the caller also has a button for the same action,** for example one that calls
 * `pickFiles`.
 *
 * - The innermost target below the pointer gets the drag. A part that takes the drag itself keeps it, and so does an input
 *   for files. The editor of core keeps only text, and images when it has `onImageDrop`.
 * - A disabled target gives no files. While a target is on the page, enabled or not, a file that nobody takes does not
 *   open in the browser in the place of the app.
 * - A folder gives no file, and the user gets a message. The files beside it come.
 */
export function useFileDrop({ onFiles, isEnabled }: FileDropOptions): FileDrop {
    const [isDragging, setIsDragging] = useState(false)
    const latest = useRef({ onFiles, isEnabled })
    latest.current = { onFiles, isEnabled }
    const stop = useRef<(() => void) | null>(null)

    // A ref and not an effect: the `View` can mount later than the component of the hook
    const dropRef = useCallback((view: ViewInstance | null) => {
        stop.current?.()
        stop.current = null
        // On the web, a `View` is an element of the page
        const element: unknown = view
        if (!(element instanceof HTMLElement)) return
        stop.current = addDropTarget(element, {
            isEnabled: () => latest.current.isEnabled,
            onDragging: setIsDragging,
            onDrop: dropped => handOver(dropped, latest.current.onFiles),
        })
    }, [])

    return { isDragging: isDragging && isEnabled, dropRef }
}

function handOver({ files, hasFolder }: DroppedFiles, onFiles: (files: File[]) => void): void {
    if (hasFolder) {
        useToastStore.getState().addToast({
            title: 'Folders cannot be added',
            // An `.app` or an `.rtfd` of macOS looks like a file, and the browser gives a folder
            body: 'Some Mac files are folders too. Drop the files in the folder, or a ZIP file of it.',
            variant: 'warning',
            duration: 6000,
        })
    }
    if (files.length > 0) onFiles(files)
}
