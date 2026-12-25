import { isAnswerLost } from '@tinycld/core/client/internal/lib/answer-lost'
import { tellAtSignIn } from '@tinycld/core/client/internal/lib/tell-at-sign-in'
import { SignInError, useAccountStep } from '@tinycld/core/client/lib/auth'
import type { Db } from '@tinycld/core/client/lib/data'
import { useDb } from '@tinycld/core/client/lib/data-context'
import { isCancelled, isSessionEnd, logDefect, sessionEnded } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { signOutOf } from '@tinycld/core/client/lib/session'
import type { Reauth } from '@tinycld/core/client/lib/use-reauth'
import { useEffect } from 'react'

// `offboard_refused` has the text of the package, and only an owner can get `last_owner`
const TEXTS: Readonly<Record<string, string>> = {
    last_owner:
        'You are the last owner of the organization. Make another person an owner first, in Settings → Members.',
    // No screen of the app gives this right
    last_superuser:
        'Your account is the last one that manages the server, so it cannot be deleted. The person who runs the server must first give this right to another account.',
    not_allowed:
        'Only you can delete this account, and only after a sign-in with your own password.',
    offboard_failed:
        'An app could not do its part of the delete, so nothing changed. Try again later.',
    server_busy: 'The server is busy, and nothing changed. Try again.',
}

const PROBABLY_DELETED =
    'The answer of the server did not arrive. You are signed out, so your account is probably deleted.'

function explained(error: unknown): unknown {
    if (!(error instanceof SignInError)) return error
    const text = TEXTS[error.code]
    return text === undefined ? error : new SignInError(error.code, { text })
}

/** The answer of the server when it does not know the session any more. */
const isGone = (error: unknown) => error instanceof SignInError && error.code === 'session_ended'

/** The sessions with a delete whose answer was lost. Not in the dialog: the user can close it and open it again. */
const lost = new WeakSet<Db>()

/** The server can end the session at any time after a lost answer, also before the app knows that the answer is lost. */
function noteLostAnswer(db: Db): void {
    if (lost.has(db)) return
    lost.add(db)
    const tell = () => {
        // A sign-out of the user clears the id of the last user, and an end by the server keeps it
        const isEndedByServer = db.auth.lastUserId === db.userId
        if (lost.has(db) && isEndedByServer) tellAtSignIn(db.auth, PROBABLY_DELETED)
    }
    if (db.isClosed) tell()
    else db.closed.addEventListener('abort', tell, { once: true })
}

/** The server does not know the session any more, but the app still shows the user. */
async function leave(db: Db): Promise<void> {
    // Another user of this device can be signed in now
    if (db.isClosed) throw sessionEnded()
    await signOutOf(db.auth)
    tellAtSignIn(db.auth, PROBABLY_DELETED)
}

const PREVIEW = 'settings.account-access.preview-delete'

/**
 * What the delete of the own account does, counted at each open of the dialog. The dialog shows only the report drafts
 * that are deleted. A count that failed shows nothing: the delete itself tells each refusal.
 */
export function useDeletePreview(withProof: Reauth['withProof'], isOpen: boolean) {
    const accountStep = useAccountStep()
    const { mutate, data } = useMutation({
        mutationKey: [PREVIEW],
        mutationFn: () =>
            withProof(() => accountStep(auth => auth.deleteAccount({ dryRun: true }))),
        onError: error => {
            if (!isCancelled(error)) logDefect(PREVIEW, error)
        },
    })
    useEffect(() => {
        if (isOpen) mutate()
    }, [isOpen, mutate])
    return data
}

/**
 * Deletes the own account. Ferrobase then signs this device out in the same way as "Sign out" does, so the clean-up of
 * the stores runs, and the sign-in form comes.
 */
export function useDeleteAccount(withProof: Reauth['withProof']) {
    const accountStep = useAccountStep()
    const db = useDb()
    if (db === null) throw new Error('useDeleteAccount needs a DataProvider above it')

    const afterLostAnswer = async (): Promise<void> => {
        try {
            await accountStep(auth => auth.listSessions())
        } catch (error) {
            if (isGone(error)) return leave(db)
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
            if (isAnswerLost(error)) {
                noteLostAnswer(db)
                return afterLostAnswer()
            }
            if (lost.has(db) && isGone(error)) return leave(db)
            // The server refused the user, so the account is there and the delete of before did not happen
            lost.delete(db)
            throw explained(error)
        }
        tellAtSignIn(db.auth, 'Your account is deleted.')
    }
}
