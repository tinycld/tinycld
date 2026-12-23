import { ReauthDialog } from '@tinycld/core/client/internal/components/ReauthDialog'
import { createProofHost } from '@tinycld/core/client/internal/lib/proof-host'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { type ReactNode, useEffect, useState } from 'react'

export interface Reauth {
    /**
     * Runs `run`. When the server refuses it with `reauth_required`, the user gives the password in the dialog, and `run`
     * runs one time more. Two calls that wait at the same time share the dialog.
     *
     * The refusal can be an error, as the one of `useAccountStep`, or a `Response` with the status 403, as the one of
     * `useServerFetch`. The second refusal goes to the caller in the same way.
     *
     * After a change of the user, `run` does not run, and the call rejects with the code `other_user`. When the user closes
     * the dialog or leaves the screen, it rejects with a `FerrobaseError` with the code `reauth_cancelled`: `errorToString`
     * gives an empty text for it, and `handleMutationErrorsWithForm` and the default `onError` of `useMutation` show nothing.
     */
    withProof<T>(run: () => Promise<T>): Promise<T>
    /** Render it. When the call comes from a dialog or a drawer, render it inside the content of that one. */
    dialog: ReactNode
}

export interface ReauthOptions {
    /**
     * Moves the focus when the dialog closes, as `onRestoreFocus` of `Dialog`. Give it when the button that starts `run` is
     * disabled while `run` runs: the focus cannot go back to a disabled button.
     */
    onRestoreFocus?: () => void
}

/**
 * For a route that needs a new proof of the user: the server refuses it when the last sign-in is some minutes old.
 *
 *     const accountStep = useAccountStep()
 *     const { withProof, dialog } = useReauth()
 *     const change = useMutation({
 *         mutationFn: (password: string) =>
 *             withProof(() => accountStep(auth => auth.changePassword(password))),
 *     })
 *
 * It works only below `DataProvider`. See "A route that needs a proof" in `CONVERSION.md`.
 */
export function useReauth({ onRestoreFocus }: ReauthOptions = {}): Reauth {
    const db = useDb()
    if (db === null) throw new Error('useReauth needs a DataProvider above it')
    const [host] = useState(() => createProofHost(db))
    useEffect(() => host.mount(), [host])
    return {
        withProof: host.withProof,
        dialog: <ReauthDialog host={host} onRestoreFocus={onRestoreFocus} />,
    }
}
