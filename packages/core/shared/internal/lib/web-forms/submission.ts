// What the page sends with its uploads and its submit.
import { z } from 'zod'

/** A route reads at most 1 MiB, and the rest of the JSON of a submit needs room. */
export const MAX_ANSWERS_BYTES = 900_000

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

/**
 * True when the JSON text has lists or objects inside each other past `MAX_DEPTH`. The JSON reader of the server fails
 * on a very deep text, so this reads the text before it, with a count and no recursion.
 */
export function isTooDeep(json: string): boolean {
    const marks = /["\\[\]{}]/g
    let depth = 0
    let isInString = false
    for (let found = marks.exec(json); found !== null; found = marks.exec(json)) {
        const [mark] = found
        if (mark === '"') isInString = !isInString
        else if (isInString) {
            // The character after `\` ends no string
            if (mark === '\\') marks.lastIndex++
        } else if (mark === '[' || mark === '{') {
            depth++
            if (depth > MAX_DEPTH) return true
        } else if (mark === ']' || mark === '}') depth--
    }
    return false
}
