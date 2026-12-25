import { useFerrobaseCollection } from '@ferrobase/client/react'
import { ferrobaseSchema } from '@ferrobase/client/schema'
import { eq } from '@tanstack/db'
import { isGone as isRowGone, saved, showRefusal } from '@tinycld/core/client/internal/lib/refusals'
import { useAuthForm } from '@tinycld/core/client/internal/lib/use-auth-form'
import { useServerFetch } from '@tinycld/core/client/lib/data-context'
import { isRecord, isUnreached } from '@tinycld/core/client/lib/errors'
import { useMutation } from '@tinycld/core/client/lib/mutations'
import { refusalOf } from '@tinycld/core/client/lib/server-fetch'
import { useMyLiveQuery } from '@tinycld/core/client/lib/use-my-live-query'
import { useReauth } from '@tinycld/core/client/lib/use-reauth'
import { useWritesAvailable } from '@tinycld/core/client/lib/use-writes-available'
import { UserError } from '@tinycld/core/client/lib/user-error'
import { z } from '@tinycld/core/client/ui/form'
import { useRef } from 'react'
import type { TextInputInstance } from 'react-native'

const useCollection = () => useFerrobaseCollection({ collection: ferrobaseSchema.app_passwords })

/** The app passwords of the own account, live, the newest first. The password itself is in no row. */
export function useAppPasswords() {
    const appPasswords = useCollection()
    const { data, isReady, isLoadingError, isCrashed } = useMyLiveQuery(
        (query, { userId }) =>
            query
                .from({ row: appPasswords })
                .where(({ row }) => eq(row.user, userId))
                .orderBy(({ row }) => row.created, 'desc'),
        { queryKey: ['app-passwords'] }
    )
    return { rows: data ?? [], isReady, isError: isLoadingError || isCrashed }
}

export type AppPasswordRow = ReturnType<typeof useAppPasswords>['rows'][number]

const REVOKE = 'settings.security.revoke-app-password'

export function useRevokeAppPassword() {
    const appPasswords = useCollection()
    return useMutation({
        mutationKey: [REVOKE],
        mutationFn: (id: string) => saved(appPasswords.delete(id), isRowGone),
        onError: showRefusal(REVOKE, { rule_denied: 'You cannot revoke this app password.' }),
    })
}

/** The answer of the server, which has the password one time only. */
export interface CreatedAppPassword {
    name: string
    password: string
}

const NAME_MAX_LENGTH = 100

// The server counts characters, and `length` counts an emoji as two
const nameSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, 'Enter a name')
        .refine(name => Array.from(name).length <= NAME_MAX_LENGTH, {
            message: `Use at most ${NAME_MAX_LENGTH} characters`,
        })
        .refine(name => !/\p{Cc}/u.test(name), {
            message: 'The name has a character that is not permitted',
        }),
})

const TEXTS: Partial<Record<string, string>> = {
    app_password_limit: 'You have 50 app passwords, and that is the limit. Revoke one first.',
    rate_limited: 'Too many attempts. Wait some minutes and try again.',
}

// The route takes no id, so a second try makes a second password
const ANSWER_LOST =
    'The answer of the server did not arrive here, or the app cannot read it. The server can have made an app password that nobody can see now. Look at your list of app passwords, and revoke it there. Then create a new one.'

function tellAnswerLost(error: unknown): never {
    throw isUnreached(error) ? new UserError(ANSWER_LOST) : error
}

function createdOf(answer: unknown): CreatedAppPassword {
    if (isRecord(answer) && typeof answer.name === 'string' && typeof answer.password === 'string')
        return { name: answer.name, password: answer.password }
    throw new UserError(ANSWER_LOST)
}

export function useCreateAppPassword(onCreated: (created: CreatedAppPassword) => void) {
    const inputRef = useRef<TextInputInstance>(null)
    const focusInput = () => {
        if (!isGone()) inputRef.current?.focus()
    }
    const serverFetch = useServerFetch()
    const { withProof, dialog: proofDialog } = useReauth({ onRestoreFocus: focusInput })
    const { available: canSend } = useWritesAvailable()
    const { control, error, isBusy, isGone, submit } = useAuthForm<
        z.infer<typeof nameSchema>,
        CreatedAppPassword
    >({
        schema: nameSchema,
        defaultValues: { name: '' },
        operation: 'settings.security.create-app-password',
        isReusable: true,
        save: async ({ name }) => {
            // With no scopes, the server gives each one
            const response = await withProof(() =>
                serverFetch('/api/auth/app-passwords', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ name }),
                }).catch(tellAnswerLost)
            )
            if (!response.ok) {
                focusInput()
                const refusal = await refusalOf(
                    response,
                    'The app password was not created.',
                    code => TEXTS[code]
                )
                return tellAnswerLost(refusal)
            }
            const answer: unknown = await response.json().catch(() => null)
            return createdOf(answer)
        },
        onSaved: onCreated,
    })
    return {
        control,
        error,
        isBusy,
        inputRef,
        proofDialog,
        // The button disables itself; this also stops the Enter key
        send: () => {
            if (canSend) submit()
        },
    }
}
