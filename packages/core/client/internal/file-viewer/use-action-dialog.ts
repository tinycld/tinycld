import type { PreviewAction } from '@tinycld/core/client/file-viewer/types'
import { useCallback, useState } from 'react'

export type DialogPart = NonNullable<PreviewAction['dialog']>

export interface OpenDialog {
    /** The button that opened it. */
    key: string
    fileId: string
    /** Counts the presses, so each one mounts a new dialog. */
    number: number
    /** Kept from the press: a hook can give a new function in each render, which would mount the dialog again. */
    Part: DialogPart
}

/** The one open dialog of the actions of a preview. `keys` are those of the buttons that the file has now. */
export function useActionDialog(fileId: string, keys: string[]) {
    const [opened, setOpened] = useState<OpenDialog | null>(null)
    const isGone = opened !== null && (opened.fileId !== fileId || !keys.includes(opened.key))
    // In the render, so no frame has the dialog of another file, and it does not open again on the way back
    if (isGone) setOpened(null)
    const open = useCallback(
        (key: string, Part: DialogPart) =>
            setOpened(before => ({ key, fileId, Part, number: (before?.number ?? 0) + 1 })),
        [fileId]
    )
    const close = useCallback(() => setOpened(null), [])
    return { opened: isGone ? null : opened, open, close }
}
