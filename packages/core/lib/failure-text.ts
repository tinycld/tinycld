import { FerrobaseError } from '@ferrobase/client'

type Refusal = Error & { code: string; reason?: string }

/** `SignInError` has its name checked: it takes the text of a `FerrobaseError`, and its module needs a session. */
const isRefusal = (error: unknown): error is Refusal =>
    error instanceof FerrobaseError ||
    (error instanceof Error && error.name === 'SignInError' && 'code' in error)

/**
 * The text of a refusal of the server for the log and the reports. Its own message can be a text that a route or a rule
 * of the app wrote for the user, with a value of the record in it.
 */
export const failureText = ({ code, reason }: Pick<Refusal, 'code' | 'reason'>): string =>
    `the request failed (${reason ?? code})`

/** The text of what the log got, which can be a message or an error. */
export function textOfDetail(detail: unknown): string {
    if (isRefusal(detail)) return failureText(detail)
    return detail instanceof Error ? detail.message : String(detail)
}

/** Each refusal in `error`, in its causes and in the errors of an `AggregateError`. */
function refusalsIn(error: unknown): Refusal[] {
    const seen = new Set<Error>()
    const waiting = [error]
    while (waiting.length > 0) {
        const next = waiting.pop()
        if (!(next instanceof Error) || seen.has(next)) continue
        seen.add(next)
        waiting.push(next.cause)
        if ('errors' in next && Array.isArray(next.errors)) waiting.push(...next.errors)
    }
    return [...seen].filter(isRefusal)
}

interface ReportedError {
    value?: string
}

/** Puts `failureText` in the place of the message of each refusal of a report. `original` is what was thrown. */
export function hideFailureTexts<T extends { exception?: { values?: ReportedError[] } }>(
    event: T,
    original: unknown
): T {
    const refusals = refusalsIn(original)
    if (refusals.length === 0 || event.exception?.values === undefined) return event
    const values = event.exception.values.map(reported => {
        const refusal = refusals.find(({ message }) => message === reported.value)
        return refusal === undefined ? reported : { ...reported, value: failureText(refusal) }
    })
    return { ...event, exception: { ...event.exception, values } }
}
