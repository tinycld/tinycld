import { FerrobaseError } from '@ferrobase/client'

/**
 * The text of a `FerrobaseError` for the log and the reports. Its own message can be a text that a route or a rule of
 * the app wrote for the user, with a value of the record in it.
 */
export const failureText = ({ code, reason }: FerrobaseError): string =>
    `the request failed (${reason ?? code})`

/** The text of what the log got, which can be a message or an error. */
export function textOfDetail(detail: unknown): string {
    if (detail instanceof FerrobaseError) return failureText(detail)
    return detail instanceof Error ? detail.message : String(detail)
}

/** Each `FerrobaseError` of `error` and of its causes. */
function failuresIn(error: unknown): FerrobaseError[] {
    const seen = new Set<unknown>()
    let next = error
    while (next instanceof Error && !seen.has(next)) {
        seen.add(next)
        next = next.cause
    }
    return [...seen].filter(found => found instanceof FerrobaseError)
}

interface ReportedError {
    value?: string
}

/** Puts `failureText` in the place of the message of each `FerrobaseError` of a report. `original` is what was thrown. */
export function hideFailureTexts<T extends { exception?: { values?: ReportedError[] } }>(
    event: T,
    original: unknown
): T {
    const failures = failuresIn(original)
    if (failures.length === 0 || event.exception?.values === undefined) return event
    const values = event.exception.values.map(reported => {
        const failure = failures.find(({ message }) => message === reported.value)
        return failure === undefined ? reported : { ...reported, value: failureText(failure) }
    })
    return { ...event, exception: { ...event.exception, values } }
}
