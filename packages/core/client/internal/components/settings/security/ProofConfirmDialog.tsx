import { Refusal } from '@tinycld/core/client/internal/components/settings/list-parts'
import type { RefusalTexts } from '@tinycld/core/client/internal/lib/refusals'
import { type AccountStep, SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { errorToString, isCancelled, logDefect } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { ConfirmDialog } from '@tinycld/core/client/ui/ConfirmDialog'
import type { ReactNode } from 'react'

const NO_TEXTS: RefusalTexts = {}

interface ProofConfirmDialogProps {
    isOpen: boolean
    onClose: () => void
    title: string
    message: string
    /** More text below the message. */
    children?: ReactNode
    confirmLabel: string
    confirmTestID: string
    isDestructive?: boolean
    onRestoreFocus?: () => void
    /** What the change does, in a few words, for the logs. */
    operation: string
    /** The change. The server can ask for a proof first. */
    change: (step: AccountStep) => Promise<void>
    /** A text for the user, by the code of the refusal. */
    texts?: RefusalTexts
    onChanged: () => void
}

function refusalText(error: Error | null, texts: RefusalTexts): string | undefined {
    if (error === null || isCancelled(error)) return undefined
    const text = error instanceof SignInError ? texts[error.code] : undefined
    return text ?? errorToString(error)
}

/**
 * Asks before a change of the account that needs a proof. A refusal shows in the dialog, which stays open then, and also
 * after a cancelled proof. Give it a new `key` for each open.
 */
export function ProofConfirmDialog(props: ProofConfirmDialogProps) {
    const { operation, change, texts = NO_TEXTS, onChanged, onClose, children, ...dialog } = props
    const accountStep = useAccountStep()
    const { withProof, dialog: proofDialog } = useReauth()
    const send = useMutation({
        mutationKey: [operation],
        mutationFn: () => withProof(() => change(accountStep)),
        onSuccess: onChanged,
        onError: error => {
            if (!isCancelled(error)) logDefect(operation, error)
        },
    })
    // The answer shows in the dialog, so the dialog stays until then
    const close = () => {
        if (!send.isPending) onClose()
    }
    return (
        <ConfirmDialog
            {...dialog}
            onClose={close}
            onConfirm={() => send.mutate()}
            isSubmitting={send.isPending}
        >
            <Refusal message={refusalText(send.error, texts)} />
            {children}
            {proofDialog}
        </ConfirmDialog>
    )
}
