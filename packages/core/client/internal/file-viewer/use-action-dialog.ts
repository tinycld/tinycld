import type {
    PreviewAction,
    PreviewActionDialogProps,
} from '@tinycld/core/client/file-viewer/types'
import { lazyPart } from '@tinycld/core/client/internal/file-viewer/lazy-part'
import { type ComponentType, useCallback, useState } from 'react'

export type DialogSource = NonNullable<PreviewAction['dialog']>

/** The button of a dialog. */
export interface DialogButton {
    key: string
    label: string
    dialog: DialogSource
}

export interface OpenDialog extends DialogButton {
    fileId: string
    /** Counts the presses, so each one mounts a new dialog. */
    number: number
    /** Made at the press: a failed load, and a hook that gives a new `load` in each render, end with it. */
    Part: ComponentType<PreviewActionDialogProps>
}

/** The one open dialog of the actions of a preview. `keys` are those of the buttons that the file has now. */
export function useActionDialog(fileId: string, keys: string[]) {
    const [opened, setOpened] = useState<OpenDialog | null>(null)
    const isGone = opened !== null && (opened.fileId !== fileId || !keys.includes(opened.key))
    // In the render, so no frame has the dialog of another file, and it does not open again on the way back
    if (isGone) setOpened(null)
    const open = useCallback(
        ({ key, label, dialog }: DialogButton) => {
            const Part = lazyPart(dialog.load, null)
            setOpened(before => {
                const number = (before?.number ?? 0) + 1
                return { key, label, dialog, Part, fileId, number }
            })
        },
        [fileId]
    )
    const close = useCallback(() => setOpened(null), [])
    return { opened: isGone ? null : opened, open, close }
}
