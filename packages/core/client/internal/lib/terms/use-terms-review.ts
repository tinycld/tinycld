import { usePackageTermsPromptStore } from '@tinycld/core/client/internal/lib/stores/package-terms-prompt-store'
import {
    type Decision,
    type PackageTermsEntry,
    usePackageTermsList,
    useTermsDecision,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useEffect, useState } from 'react'

interface TermsReviewOptions {
    /** After the server took an acceptance, with the name of the package. */
    onAccepted?: (name: string) => void
}

/**
 * A list of the apps with terms, and which of them is open in the `TermsDialog`. The start page does not send the owner to
 * the terms after it: the owner sees them here.
 */
export function useTermsReview({ onAccepted }: TermsReviewOptions = {}) {
    const { entries, unreadable, areDecisionsKnown, isReady, isError, retry } =
        usePackageTermsList()
    // The name and not the entry: the state of the open one can change
    const [openName, setOpenName] = useState<string | null>(null)
    const close = () => setOpenName(null)
    const { decide, isPending } = useTermsDecision({
        onDecided: decision => {
            if (decision === 'accepted' && openName !== null) onAccepted?.(openName)
            close()
        },
    })
    // Else the dialog, which closes when the decisions are lost, would open again by itself when they come back
    if (openName !== null && !areDecisionsKnown) close()
    // Before the decisions are known, each state would read "Not accepted"
    const known = areDecisionsKnown ? entries : []

    const markPrompted = usePackageTermsPromptStore(s => s.markPrompted)
    useEffect(markPrompted, [markPrompted])

    return {
        entries: known,
        unreadable,
        isReady,
        isError,
        isEmpty: isReady && entries.length === 0 && unreadable.length === 0,
        retry,
        open: setOpenName,
        /** The props of the `TermsDialog`. */
        dialog: {
            entry: known.find(entry => entry.package === openName) ?? null,
            onClose: close,
            onDecide: ({ package: name, version }: PackageTermsEntry, decision: Decision) =>
                decide({ package: name, version, decision }),
            isSubmitting: isPending,
        },
    }
}
