import { ReauthDialog } from '@tinycld/core/client/internal/components/ReauthDialog'
import { createProofHost } from '@tinycld/core/client/internal/lib/proof-host'
import { type ReactNode, useEffect, useState } from 'react'

export interface Reauth {
    /**
     * Runs `run`. When the server refuses it with `reauth_required`, the user gives the password in the dialog, and `run`
     * runs one time more. Two calls that wait at the same time share the dialog.
     *
     * It rejects with the error of `run`, also when that is a second `reauth_required`. When the user closes the dialog or
     * leaves the screen, it rejects with a `FerrobaseError` with the code `reauth_cancelled`: `errorToString` gives an empty
     * text for it, and `handleMutationErrorsWithForm` and the default `onError` of `useMutation` show nothing.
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
 *     const { withProof, dialog } = useReauth()
 *     const change = useMutation({
 *         mutationFn: (password: string) =>
 *             withProof(() => signInStep(auth => auth.changePassword(password))),
 *     })
 *
 * `run` must reject with an error whose `code` is `reauth_required`, as `signInStep` does. It works only below
 * `DataProvider`. See "A route that needs a proof" in `CONVERSION.md`.
 */
export function useReauth({ onRestoreFocus }: ReauthOptions = {}): Reauth {
    const [host] = useState(createProofHost)
    useEffect(() => host.mount(), [host])
    return {
        withProof: host.withProof,
        dialog: <ReauthDialog host={host} onRestoreFocus={onRestoreFocus} />,
    }
}
