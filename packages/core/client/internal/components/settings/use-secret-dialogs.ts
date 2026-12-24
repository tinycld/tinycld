import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'

/**
 * `useDialogs` for a list with a form whose answer has a secret, which the next dialog shows one time. The secret is not in
 * the row: on native, a sheet does not open in a page that the user left, so nothing in it would take the secret away.
 */
export function useSecretDialogs<Kind extends string, Row, Secret>(first: Kind) {
    const dialogs = useDialogs<Kind, Row>(first)
    const { secret, show, hide } = useShownSecret<Secret>()
    return {
        ...dialogs,
        secret,
        /** When the user left the page before the answer, the form closes and the secret is dropped. */
        openSecret: (kind: Kind, next: Secret) => {
            if (show(next)) dialogs.open(kind)
            else dialogs.close()
        },
        /** Call it when the content of the closed dialog is gone (`WhenGone`): a sheet shows the secret while it slides out. */
        dropSecret: hide,
    }
}
