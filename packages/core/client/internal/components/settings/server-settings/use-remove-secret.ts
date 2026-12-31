import { FerrobaseError } from '@ferrobase/client'
import type { ServerField } from '@tinycld/core/client/internal/lib/operator/server-form'
import {
    operatorAccess,
    removeStored,
} from '@tinycld/core/client/internal/lib/operator/server-save'
import { settingErrorText } from '@tinycld/core/client/internal/lib/operator/setting-errors'
import {
    useOperatorWrite,
    useRefreshOperator,
} from '@tinycld/core/client/internal/lib/operator/use-operator'
import { SignInError } from '@tinycld/core/client/lib/auth'
import { captureException } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useState } from 'react'

const NEEDED_TEXT = 'The server needs this value for another setting. Change that one first.'

export function refusalOf(error: unknown): string | undefined {
    // The user closed the password dialog
    if (error instanceof FerrobaseError && error.code === 'reauth_cancelled') return undefined
    if (!(error instanceof SignInError)) return 'The server did not answer. Try again.'
    // The server refuses a removal that would stop its next start
    if (error.code === 'invalid_value') return NEEDED_TEXT
    return settingErrorText(error) ?? 'The server did not remove the value. Try again.'
}

/** "Remove" of one stored secret: an action of its own, with a question before it. */
export function useRemoveSecret({ key, name }: ServerField, onSettled?: () => void) {
    const write = useOperatorWrite()
    const refresh = useRefreshOperator()
    const { withProof, dialog } = useReauth()
    const [isAsked, setIsAsked] = useState(false)
    const [refusal, setRefusal] = useState<string>()
    const removal = useMutation({
        mutationFn: async () => {
            try {
                await withProof(() => removeStored(operatorAccess(write), key))
            } finally {
                await refresh()
                onSettled?.()
            }
        },
        onSuccess: () => setRefusal(undefined),
        onError: error => {
            const isExpected = error instanceof SignInError || error instanceof FerrobaseError
            if (!isExpected) captureException(`settings.remove.${name}`, error)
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
