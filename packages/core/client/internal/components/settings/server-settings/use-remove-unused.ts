import { refusalOf } from '@tinycld/core/client/internal/components/settings/server-settings/use-remove-secret'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    operatorAccess,
    removeUnused,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import {
    useOperatorWrite,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { captureException } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useState } from 'react'

/** "Remove the values that are not in use", with a question before it. */
export function useRemoveUnused(
    name: string,
    fields: readonly ServerField[],
    onSettled?: () => void
) {
    const write = useOperatorWrite()
    const refresh = useRefreshOperator()
    const { withProof, dialog } = useReauth()
    const [isAsked, setIsAsked] = useState(false)
    const [refusal, setRefusal] = useState<string>()
    const removal = useMutation({
        mutationFn: async () => {
            try {
                await withProof(() => removeUnused(operatorAccess(write), fields))
            } finally {
                await refresh()
                onSettled?.()
            }
        },
        onSuccess: () => setRefusal(undefined),
        onError: error => {
            if (!(error instanceof SignInError)) {
                captureException(`settings.remove-unused.${name}`, error)
            }
            setRefusal(refusalOf(error))
        },
    })
    return {
        isAsked,
        ask: () => {
            setRefusal(undefined)
            setIsAsked(true)
        },
        cancel: () => setIsAsked(false),
        remove: () => {
            setIsAsked(false)
            removal.mutate()
        },
        isPending: removal.isPending,
        refusal,
        proofDialog: dialog,
    }
}
