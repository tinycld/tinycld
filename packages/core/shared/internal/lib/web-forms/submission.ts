// What the page sends with its uploads and its submit.
import { z } from 'zod'

/** A route reads at most 1 MiB, and the rest of the JSON of a submit needs room. */
export const MAX_ANSWERS_BYTES = 900_000

export const ANSWERS_TOO_LONG_TEXT = 'The answers are too long'

/** All file fields together. The rows of one submission are created in one transaction, whose time has a limit. */
export const MAX_FILES = 100

/** One id for each load of the page. It has no `:`, so that no id can end the subject of a ticket in another way. */
export const clientIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/)

export const submissionSchema = z.object({
    answers: z.record(z.string(), z.unknown()),
    /** The tickets of the uploads, by the key of the file field. */
    files: z.record(z.string(), z.array(z.string())),
    clientId: clientIdSchema,
    stamp: z.string(),
    /** A field that no person sees. Only a program that fills each field writes in it. */
    website: z.string(),
    proof: z.object({ number: z.number(), token: z.string() }).optional(),
})

export type Submission = z.infer<typeof submissionSchema>

/** The body of a page is some 5 deep. */
const MAX_DEPTH = 16
// A call of a route has 16 MiB, and a JSON value takes far more memory than its text: it ends at some 15,000 rows of 2
// cells, or 60,000 empty objects. An object with keys of its own takes the most, so objects have a limit of their own.
// Any visitor can send as much as these permit, and no person types more. A form has no limit of rows for its tables:
// these allow some 4,900 rows of 2 cells each
const MAX_OBJECTS = 5_000
const MAX_VALUES = 20_000

/**
 * True when the JSON text is more than a call of the server can read: too deep, or with too many objects or values. So
 * this counts in the text, before the JSON reader and with no recursion. Each value of a list or an object comes after
 * `[`, `{` or `,`, so these count the values.
 */
export function isTooLargeToRead(json: string): boolean {
    const marks = /["\\[\]{},]/g
    let depth = 0
    let objects = 0
    let values = 0
    let isInString = false
    for (let found = marks.exec(json); found !== null; found = marks.exec(json)) {
        const [mark] = found
        if (mark === '"') isInString = !isInString
        else if (isInString) {
            // The character after `\` ends no string
            if (mark === '\\') marks.lastIndex++
        } else if (mark === ']' || mark === '}') depth--
        else {
            values++
            if (mark !== ',') depth++
            if (mark === '{') objects++
            if (depth > MAX_DEPTH || objects > MAX_OBJECTS || values > MAX_VALUES) return true
        }
    }
    return false
}

/** The problem of answers that no submit takes, at the longest answer, or null. A page asks before it sends a byte. */
export function answersIssue(
    answers: Record<string, unknown>
): { path: [string]; message: string } | null {
    const json = JSON.stringify({ answers })
    const bytes = new TextEncoder().encode(JSON.stringify(answers)).length
    if (bytes <= MAX_ANSWERS_BYTES && !isTooLargeToRead(json)) return null
    const longest = longestAnswer(answers)
    return longest === undefined ? null : { path: [longest], message: ANSWERS_TOO_LONG_TEXT }
}

/** The key of the answer with the longest JSON text, or undefined when there is no answer. */
export function longestAnswer(answers: Record<string, unknown>): string | undefined {
    const sizes = Object.entries(answers).map(
        ([key, value]) => [key, JSON.stringify(value)?.length ?? 0] as const
    )
    const [longest] = sizes.sort(([, a], [, b]) => b - a)
    return longest?.[0]
}
