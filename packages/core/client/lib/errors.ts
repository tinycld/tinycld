import { FerrobaseError } from '@ferrobase/client'
import { LEFT_FORM_TITLE, showErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { failureText } from '@tinycld/core/client/internal/lib/failure-text'
import { fieldLabel } from '@tinycld/core/client/internal/lib/field-label'
import { isFormGone } from '@tinycld/core/client/internal/lib/gone-forms'
import { log } from '@tinycld/core/client/lib/logger'
import { UserError } from '@tinycld/core/client/lib/user-error'
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

/** The message of `error` when it is written for the user, else null: the user cannot use the text of a defect. */
function textForUser(error: unknown): string | null {
    if (typeof error === 'string') return error
    const isForUser = error instanceof FerrobaseError || error instanceof UserError
    return isForUser && error.message !== '' ? error.message : null
}

/**
 * The text of `error` for the user: the message of a `FerrobaseError` or a `UserError`, a text of its own for a server
 * that did not answer, and `fallback` for the rest. It is empty when the user closed the dialog of `useReauth`: they know
 * that, so nothing must show.
 */
export function errorToString(error: unknown, fallback = 'An unexpected error occurred'): string {
    if (isProofCancelled(error)) return ''
    // First: the message of these errors is the text of the network layer
    if (isUnreached(error)) return 'The server could not be reached.'
    if (error instanceof FerrobaseError && error.code === 'unknown_outcome') {
        return UNKNOWN_OUTCOME_MESSAGE
    }
    // The message of the server has byte counts and the name of a setting
    if (error instanceof FerrobaseError && error.code === 'write_too_large') {
        return WRITE_TOO_LARGE_MESSAGE
    }
    // The bounds of a read of the server. Its message has byte counts and names a part of the server code.
    if (error instanceof FerrobaseError && READ_BOUND_CODES.has(error.code)) {
        return 'There is too much data to show at one time.'
    }
    return textForUser(error) ?? fallback
}

const WRITE_TOO_LARGE_MESSAGE = 'This change is too large to save in one step. Nothing changed.'
const READ_BOUND_CODES = new Set(['too_many_rows', 'result_too_large'])

/** The messages of the fields at fault, or null when the error names no field. */
export function extractValidationErrors(error: unknown): Record<string, string> | null {
    if (error instanceof FerrobaseError) {
        return error.field === undefined ? null : { [error.field]: error.message }
    }
    // An error of our own code that names more than one field
    if (!isRecord(error) || !isRecord(error.errors)) return null
    const texts = Object.entries(error.errors).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string'
    )
    return texts.length === 0 ? null : Object.fromEntries(texts)
}

/** The text of a write that got no answer from the server. */
export const SERVER_UNREACHED_MESSAGE = "Your change wasn't saved: the server could not be reached."

/**
 * The text of a write that went out and got no answer: the server can have saved it. It must be true for each form, also
 * for one that would make a second record.
 */
export const UNKNOWN_OUTCOME_MESSAGE =
    'The server did not answer. Your change may be saved: look before you try again.'

/** A request or a write that got no answer. `ServerUnreachableError` has its name checked: its module needs a session. */
export const isUnreached = (error: unknown): boolean =>
    error instanceof FerrobaseError
        ? error.code === 'offline'
        : isRecord(error) && error.name === 'ServerUnreachableError'

// `user_changed`: a refresh gave the session of another user, whom another tab signed in
const SESSION_END_CODES = new Set(['closed', 'signed_out', 'other_user', 'user_changed'])

/** The request ended because its user signed out, or because another user signed in. It is no failure to show. */
export const isSessionEnd = (error: unknown): boolean =>
    error instanceof FerrobaseError && SESSION_END_CODES.has(error.code)

/** The user closed the dialog of `useReauth`, or left its screen. */
const isProofCancelled = (error: unknown): boolean =>
    error instanceof FerrobaseError && error.code === 'reauth_cancelled'

/**
 * The user cancelled the request, so there is nothing to tell. The time limit of the `auth` client of Ferrobase has the
 * same name: a mutation must call that client through `useAccountStep` or `signInStep`, which give it a text.
 */
export const isCancelled = (error: unknown): boolean =>
    isProofCancelled(error) || (isRecord(error) && error.name === 'AbortError')

/** The error of a save whose user is gone. `original` is its own error, if it had one: the log gets only the code. */
export function sessionEnded(original?: unknown): FerrobaseError {
    const error = new FerrobaseError('other_user', 'The user changed before the answer came')
    if (original instanceof FerrobaseError) error.cause = original.code
    return error
}

/** The line in the log for a save whose user is gone. The save itself can have succeeded. */
export function logSessionEnd(operation: string, error: unknown): void {
    const code = error instanceof FerrobaseError ? (error.cause ?? error.code) : undefined
    log.info('mutation.session-ended', 'the user changed while a save ran', { operation, code })
}

/**
 * `log.error` for a failure of a request. The message of a `FerrobaseError` can be a text that a route or a rule of the
 * app wrote for the user, with a value of the record in it, so the log gets only the code, the reason and the field.
 */
export function logFailure(context: string, error: unknown, extra?: Record<string, unknown>): void {
    if (!(error instanceof FerrobaseError)) {
        log.error(context, error, extra)
        return
    }
    const { code, reason, field } = error
    if (code === 'impersonating') {
        // A refusal of our own, which the user sees: no defect
        log.info(context, 'a route was refused during an impersonation', extra)
        return
    }
    const detail = { reason, field }
    log.error(context, new FerrobaseError(code, failureText(error), undefined, detail), extra)
}

/**
 * For an `onError` that shows the error with `errorToString` and writes no log: the user sees only the general text of
 * a defect, so the log must keep the defect itself. A refusal with a text for the user leaves no line, and a server that
 * did not answer is no defect.
 */
export function logDefect(operation: string, error: unknown): void {
    if (textForUser(error) !== null || isUnreached(error)) return
    logFailure('mutation.error', error, { operation })
}

// The error of an atomic write does not tell which row failed. This keeps the collections of the write that have the
// field at fault.
const batchOwners = new WeakMap<FerrobaseError, ReadonlySet<string>>()

/** For `writeBatch`: `owners` are the addresses of the collections in the write that have the field of `error`. */
export function noteBatchError(error: FerrobaseError, owners: ReadonlySet<string>): void {
    batchOwners.set(error, owners)
}

/** False for a field that can be of a row of another collection than the one of the form. */
export function belongsToForm(error: unknown, collection: string | undefined): boolean {
    const owners = error instanceof FerrobaseError ? batchOwners.get(error) : undefined
    if (owners === undefined) return true
    return collection !== undefined && owners.size === 1 && owners.has(collection)
}

export interface FormErrorHandler<T extends FieldValues = FieldValues> {
    setError: UseFormSetError<T>
    getValues: () => T
    /** What the form was doing, in a few words, for the logs. */
    operation?: string
    /**
     * The collection that the form edits, as `<package>/<collection>`. An `atomic()` write needs it: two collections of
     * the write can have a field of the same name, and then the error is a message, not an error of the field.
     */
    collection?: string
    /**
     * For a form that shows a refusal in its own `FormErrorSummary`, not in a message outside the form. The errors of
     * the fields that the form has go to the fields. `root` (type `server`) gets only what no field shows: the text of
     * the server, or `SERVER_UNREACHED_MESSAGE`.
     */
    rootMessage?: boolean
}

/** Gives the messages of the fields that the form does not have. */
function placeFieldErrors<T extends FieldValues>(
    form: FormErrorHandler<T>,
    errors: Record<string, string>
): string[] {
    const fields = new Set(Object.keys(form.getValues()))
    const unplaced: string[] = []
    for (const [field, message] of Object.entries(errors)) {
        if (fields.has(field)) form.setError(field as Path<T>, { type: 'server', message })
        else unplaced.push(message)
    }
    return unplaced
}

/**
 * A text such as "Too long" tells nothing without its field, so each field of the form gives its name. The other texts
 * are also true for a form that saves nothing, such as the sign-in.
 */
function showLostRefusal<T extends FieldValues>(
    form: FormErrorHandler<T>,
    error: unknown,
    fieldErrors: Record<string, string> | null
): void {
    const fields = new Set(Object.keys(form.getValues()))
    const texts = Object.entries(fieldErrors ?? {}).map(([field, message]) =>
        fields.has(field) ? `${fieldLabel(field)}: ${message}` : message
    )
    const body = texts.join('\n') || errorToString(error)
    const operation = form.operation ?? 'unknown'
    showErrorNotice({ title: LEFT_FORM_TITLE, body, operation })
}

function setRootError<T extends FieldValues>(
    form: FormErrorHandler<T>,
    error: unknown,
    fieldErrors: Record<string, string> | null
): void {
    const texts = fieldErrors ? placeFieldErrors(form, fieldErrors) : [errorToString(error)]
    if (texts.length === 0) return
    const message = isUnreached(error) ? SERVER_UNREACHED_MESSAGE : texts.join(' ')
    form.setError('root', { type: 'server', message })
}

/**
 * The `onError` of a mutation that saves a form. An error of a field goes to the field. All else is a message for the
 * user, or the root error of the form with `rootMessage`. When the form left the screen before the answer, each error is
 * a message. This needs `setError` of the `useForm` of `@tinycld/core/client/ui/form`.
 */
export function handleMutationErrorsWithForm<T extends FieldValues = FieldValues>(
    form: FormErrorHandler<T>
) {
    const operation = form.operation ?? 'unknown'
    return (error: unknown): void => {
        if (isCancelled(error)) return
        if (isSessionEnd(error)) {
            logSessionEnd(operation, error)
            return
        }
        const fieldErrors = belongsToForm(error, form.collection)
            ? extractValidationErrors(error)
            : null
        if (fieldErrors === null) logDefect(operation, error)
        if (isFormGone(form.setError)) {
            showLostRefusal(form, error, fieldErrors)
            return
        }
        if (form.rootMessage) {
            setRootError(form, error, fieldErrors)
            return
        }
        const texts = fieldErrors ? placeFieldErrors(form, fieldErrors) : [errorToString(error)]
        if (texts.length === 0) return
        const body = isUnreached(error) ? SERVER_UNREACHED_MESSAGE : texts.join(' ')
        showErrorNotice({ title: 'Something went wrong', body, operation })
    }
}

/** The same as `log.error`, which new code uses. */
export function captureException(context: string, error: unknown, extra?: Record<string, unknown>) {
    log.error(context, error, extra)
}
