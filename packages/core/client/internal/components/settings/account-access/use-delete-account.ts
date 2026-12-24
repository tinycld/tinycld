import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { useSignInNoticeStore } from '@tinycld/core/client/internal/lib/stores/sign-in-notice-store'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import { isSessionEnd } from '@tinycld/core/client/lib/errors'
import type { Reauth } from '@tinycld/core/client/lib/use-reauth'

// `offboard_refused` has the text of the package, and only an owner can get `last_owner`
const TEXTS: Readonly<Record<string, string>> = {
    last_owner:
        'You are the last owner of the organization. Make another person an owner first, in Settings → Members.',
    last_superuser:
        'The server needs your account: it is the last one that manages the server. Give another person this right first.',
    not_allowed:
        'Only you can delete this account, and only after a sign-in with your own password.',
    offboard_failed:
        'An app could not do its part of the delete, so nothing changed. Try again later.',
    server_busy: 'The server is busy, and nothing changed. Try again.',
}

function explained(error: unknown): unknown {
    if (!(error instanceof SignInError)) return error
    const text = TEXTS[error.code]
    return text === undefined ? error : new SignInError(error.code, { text })
}

/**
 * Deletes the own account. Ferrobase then signs this device out in the same way as "Sign out" does, so the clean-up of
 * the stores runs, and the sign-in form comes.
 */
export function useDeleteAccount(withProof: Reauth['withProof']) {
    const accountStep = useAccountStep()

    async function afterLostAnswer(): Promise<never> {
        try {
            await accountStep(auth => auth.listSessions())
        } catch (error) {
            // The server knows the session no more: the app shows the sign-in form
            if (isSessionEnd(error)) throw error
            const text =
                'The answer of the server did not arrive, so it is not known if your account is deleted. Try again when the connection is back.'
            throw new SignInError('offline', { text })
        }
        // After a time-out the server can still be at work
        const text =
            'The answer of the server did not arrive. Your account was still there a moment ago. Wait a minute before you try again.'
        throw new SignInError('offline', { text })
    }

    return async (): Promise<void> => {
        try {
            await withProof(() => accountStep(auth => auth.deleteAccount()))
        } catch (error) {
            if (isAnswerLost(error)) return afterLostAnswer()
            throw explained(error)
        }
        useSignInNoticeStore.getState().setNotice('Your account is deleted.')
    }
}
