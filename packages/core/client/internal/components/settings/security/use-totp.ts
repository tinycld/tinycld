import {
    useReadSecondFactor,
    useRefreshSecurity,
    useSecondFactor,
} from '@tinycld/core/client/internal/components/settings/security/use-security-state'
import { useDialogs } from '@tinycld/core/client/internal/components/settings/use-dialogs'
import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useShownSecret } from '@tinycld/core/client/internal/lib/use-shown-secret'
import { type AccountStep, SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { isCancelled } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useState } from 'react'

const START_SETUP = 'settings.security.start-totp'

interface TotpSetup {
    secret: string
    otpauthUrl: string
}

type Secret = { kind: 'setup'; setup: TotpSetup } | { kind: 'codes'; codes: string[] }

const EXPIRED = 'The setup took too long, or too many codes were wrong. Start again.'

const CODES_LOST =
    'Two-step verification is on, but your recovery codes did not arrive here. Select “New recovery codes” to get them.'

const ALREADY_ON =
    'Two-step verification is on already. If you did not save your recovery codes, select “New recovery codes”.'

const NEW_CODES_LOST =
    'The answer of the server did not arrive, so your old recovery codes may have stopped. Select “New recovery codes” again.'

const NEW_CODES_NOT_SHOWN =
    'Your new recovery codes did not show, so they are lost, and the old ones stopped. Select “New recovery codes” to make new ones.'

const hasCode = (error: unknown, code: string) =>
    error instanceof SignInError && error.code === code

/** The authenticator app of the own account. */
export function useTotp() {
    const { data: state, isError, refetch } = useSecondFactor()
    const readState = useReadSecondFactor()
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
            if (hasCode(error, 'already_enrolled')) await endSetup(ALREADY_ON)
            else showRefusal(START_SETUP, {})(error)
        },
    })

    const confirm = async (code: string) => {
        try {
            const { recoveryCodes } = await withProof(() =>
                accountStep(auth => auth.confirmMfaEnrol(code))
            )
            // The server gives the codes one time, so codes that do not show are lost
            if (!show({ kind: 'codes', codes: recoveryCodes })) setMessage(CODES_LOST)
        } catch (error) {
            if (isCancelled(error)) throw error
            // The server can have turned it on although its answer did not arrive. The next code then gets
            // `pending_expired`, so no error alone says that the setup failed.
            const now = await readState()
            if (now?.isEnrolled) await endSetup(CODES_LOST)
            else if (now && hasCode(error, 'pending_expired')) await endSetup(EXPIRED)
            // For the form of the setup, which stays
            else throw error
            return
        }
        await refresh()
    }

    /** The setup can be on: an answer that did not arrive looks like a failure. */
    const cancel = async () => {
        hide()
        const now = await readState()
        if (now?.isEnrolled) setMessage(CODES_LOST)
    }

    return {
        isOn: state?.isEnrolled === true && secret === null,
        isOff: state?.isEnrolled === false && secret === null,
        isRequired: state?.isRequired === true,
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
        cancel: () => void cancel(),
        hide,
        proofDialog,
        dialog,
        openDialog: open,
        closeDialog: close,
        // An old message goes at the start of a change, and not at its end: the change can set a new one
        disable: (step: AccountStep) => {
            setMessage(null)
            return step(auth => auth.disableMfa())
        },
        regenerate: async (step: AccountStep) => {
            setMessage(null)
            try {
                const codes = await step(auth => auth.newRecoveryCodes())
                if (!show({ kind: 'codes', codes })) setMessage(NEW_CODES_NOT_SHOWN)
            } catch (error) {
                // On the page too: the user can close the dialog and keep codes that do not work
                if (isAnswerLost(error)) setMessage(NEW_CODES_LOST)
                throw error
            }
        },
        onChanged: () => {
            close()
            void refresh()
        },
    }
}
