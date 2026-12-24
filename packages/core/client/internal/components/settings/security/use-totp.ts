import {
    useRefreshSecurity,
    useSecondFactor,
} from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'
import { type AccountStep, SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useState } from 'react'

const START_SETUP = 'settings.security.start-totp'

interface TotpSetup {
    secret: string
    otpauthUrl: string
}

type Secret = { kind: 'setup'; setup: TotpSetup } | { kind: 'codes'; codes: string[] }

/** The refusals after which the setup on the screen has no use. */
const ENDS: Partial<Record<string, string>> = {
    pending_expired: 'The setup took too long, or too many codes were wrong. Start again.',
    already_enrolled: 'An authenticator app is set up already, on another device.',
}

const endOf = (error: unknown) => (error instanceof SignInError ? ENDS[error.code] : undefined)

/** The authenticator app of the own account. */
export function useTotp() {
    const { data: state, isError, refetch } = useSecondFactor()
    const refresh = useRefreshSecurity()
    const accountStep = useAccountStep()
    const { withProof, dialog: proofDialog } = useReauth()
    const { secret, show, hide } = useShownSecret<Secret>()
    const [message, setMessage] = useState<string | null>(null)
    const { dialog, open, close } = useDialogs<'disable' | 'regenerate', never>('disable')

    const endSetup = async (text: string) => {
        setMessage(text)
        hide()
        await refresh()
    }

    const start = useMutation({
        mutationKey: [START_SETUP],
        // It gives no data: the data of a mutation stays in a cache, and this has the key
        mutationFn: async () => {
            const setup = await withProof(() => accountStep(auth => auth.startMfaEnrol()))
            show({ kind: 'setup', setup })
        },
        onError: async error => {
            const end = endOf(error)
            if (end === undefined) showRefusal(START_SETUP, {})(error)
            else await endSetup(end)
        },
    })

    const confirm = async (code: string) => {
        try {
            const { recoveryCodes } = await withProof(() =>
                accountStep(auth => auth.confirmMfaEnrol(code))
            )
            show({ kind: 'codes', codes: recoveryCodes })
        } catch (error) {
            const end = endOf(error)
            // The other errors are for the form of the setup, which stays
            if (end === undefined) throw error
            await endSetup(end)
            return
        }
        await refresh()
    }

    return {
        isOn: state?.isEnrolled === true && secret === null,
        isOff: state?.isEnrolled === false && secret === null,
        codesLeft: state?.codesLeft ?? 0,
        isError: isError && secret === null,
        retry: () => void refetch(),
        message,
        setup: secret?.kind === 'setup' ? secret.setup : null,
        codes: secret?.kind === 'codes' ? secret.codes : null,
        start: () => {
            if (start.isPending) return
            setMessage(null)
            start.mutate()
        },
        confirm,
        hide,
        proofDialog,
        dialog,
        openDialog: open,
        closeDialog: close,
        disable: (step: AccountStep) => step(auth => auth.disableMfa()),
        regenerate: async (step: AccountStep) => {
            const codes = await step(auth => auth.newRecoveryCodes())
            show({ kind: 'codes', codes })
        },
        onChanged: () => {
            close()
            void refresh()
        },
    }
}
