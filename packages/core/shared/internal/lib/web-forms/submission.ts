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
