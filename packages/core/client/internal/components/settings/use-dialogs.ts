import { useCallback, useState } from 'react'

export interface OpenedDialog<Kind extends string, Row> {
    /** Another one for each open. Give it to the dialog as its `key`. */
    id: number
    isOpen: boolean
    kind: Kind
    row?: Row
}

/**
 * The one dialog of a list that is open, and the row that it is about. `first` is the kind before the first open. The row
 * stays after the close, so it must not have a secret: `useSecretDialogs` is for that.
 */
export function useDialogs<Kind extends string, Row>(first: Kind) {
    // All but `isOpen` stays after the close: on a phone, the dialog still shows it while it slides out
    const [dialog, setDialog] = useState<OpenedDialog<Kind, Row>>({
        id: 0,
        isOpen: false,
        kind: first,
    })
    // Always the same function, so a row that gets it can stay as it is when a dialog opens
    const open = useCallback(
        (kind: Kind, row?: Row) =>
            setDialog(({ id }) => ({ id: id + 1, isOpen: true, kind, row })),
        []
    )
    // The answer to a slow delete can come when the user closed its dialog and opened another one
    const close = () =>
        setDialog(current => (current.id === dialog.id ? { ...current, isOpen: false } : current))
    return { dialog, open, close }
}
