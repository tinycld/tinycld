// What the settings screens with a form or a list do with a refusal of the server.
import { FerrobaseError } from '@ferrobase/client'
import type { Transaction } from '@tanstack/db'
import { errorToString, handleMutationErrorsWithForm } from '@tinycld/core/client/lib/errors'
import { performMutations } from '@tinycld/core/client/lib/mutations'
import { UserError } from '@tinycld/core/client/lib/user-error'

/** The text for the user, by the code of the error. */
export type RefusalTexts = Readonly<Record<string, string>>

/** The error with a text that a person understands. The message of a rule or an index is a text for a developer. */
export function explained(error: unknown, texts: RefusalTexts): unknown {
    if (!(error instanceof FerrobaseError)) return error
    const { code, field, reason } = error
    const text = texts[code]
    // With the code, `errorToString` gives its own text for it
    if (text !== undefined && code === 'unknown_outcome') return new UserError(text)
    return text === undefined ? error : new FerrobaseError(code, text, undefined, { field, reason })
}

/** The `onError` of a write that no form shows. */
export const showRefusal = (operation: string, texts: RefusalTexts) => (error: unknown) =>
    handleMutationErrorsWithForm({ setError: () => {}, getValues: () => ({}), operation })(
        explained(error, texts)
    )

export const hasCode = (code: string) => (error: unknown) =>
    error instanceof FerrobaseError && error.code === code

/** For a refusal of a hook of the server, which gives its own code as the reason. */
export const hasReason = (reason: string) => (error: unknown) =>
    error instanceof FerrobaseError && error.code === 'rejected' && error.reason === reason

/** A row that is gone is what a delete wants. */
export const isGone = hasCode('not_found')

/** What a user can do about a record that a package keeps from its delete, or null for another error. */
export function textOfUse(error: unknown): string | null {
    // The relation of a package: its message is for a developer
    if (hasCode('conflict')(error)) {
        return 'Remove it from the places that need it, then try again.'
    }
    // The hook of a package, which wrote its message for the user
    return hasCode('rejected')(error) ? errorToString(error) : null
}

/** Waits for a write. A refusal that says that the server has the result already (`isDoneBy`) is a success. */
export async function saved(transaction: Transaction, isDoneBy: (error: unknown) => boolean) {
    try {
        await performMutations(function* () {
            yield transaction
        })
    } catch (error) {
        if (!isDoneBy(error)) throw error
    }
}
