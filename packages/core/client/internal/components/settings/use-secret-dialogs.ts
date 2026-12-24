import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'
import { useLayoutEffect, useRef } from 'react'

/**
 * `useDialogs` for a list with a form whose answer has a secret, which the next dialog shows one time. The secret is not in
 * the row: on native, a sheet does not open in a page that the user left, so nothing in it would take the secret away.
 */
export function useSecretDialogs<Kind extends string, Row, Secret>(first: Kind) {
    const dialogs = useDialogs<Kind, Row>(first)
    const { secret: shown, show, hide } = useShownSecret<{ kind: Kind; secret: Secret }>()
    const { isOpen, kind } = dialogs.dialog
    const isInUse = isOpen && kind === shown?.kind
    // Before the clean-up of `WhenGone`, whose callback can be of the render before the close
    const latestInUse = useRef(isInUse)
    useLayoutEffect(() => {
        latestInUse.current = isInUse
    })
    return {
        ...dialogs,
        secret: shown?.secret ?? null,
        /** When the user left the page before the answer, the form closes and the secret is dropped. */
        openSecret: (next: Kind, secret: Secret) => {
            if (show({ kind: next, secret })) dialogs.open(next)
            else dialogs.close()
        },
        /**
         * Call it when the content of the closed dialog is gone (`WhenGone`): a sheet shows the secret while it slides out.
         * An open dialog keeps its secret: its content can go and mount again, in StrictMode and in another host.
         */
        dropSecret: () => {
            if (!latestInUse.current) hide()
        },
    }
}
