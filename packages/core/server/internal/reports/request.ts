// The body of a request to the routes that run a report. Only these routes load this file: its schemas take memory.
import { RouteRefused, wrongPart } from '@tinycld/core/server/internal/reports/answers'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import { MAX_CHOICE_VALUES } from '@tinycld/core/shared/internal/reports/params'
import { zoneProblem } from '@tinycld/core/shared/internal/reports/zone'

const MOST_SEARCH = 200
const MOST_ZONE_WORDS = 100
/** That of a route with no `stream`. */
const MOST_BODY_BYTES = 1024 * 1024

const day = z.string().refine(isIsoDay, 'a day is YYYY-MM-DD')
const zone = z
    .strictObject({ name: z.string(), changes: z.array(z.tuple([z.number(), z.number()])) })
    .superRefine((value, context) => {
        const problem = zoneProblem(value)
        if (problem) context.addIssue({ code: 'custom', message: problem })
    })
const groupKeys = z.array(z.array(z.unknown()))

const definition = {
    spec: z.unknown().optional(),
    reportId: z.string().optional(),
    params: z.record(z.string(), z.unknown()).optional(),
    query: z.record(z.string(), z.string()).optional(),
}

const view = {
    expand: groupKeys.optional(),
    expandAll: z.boolean().optional(),
    collapse: groupKeys.optional(),
    sort: z.array(z.strictObject({ col: z.string(), dir: z.string().optional() })).optional(),
    zone: zone.optional(),
}

export const runBodySchema = z.strictObject({
    ...definition,
    options: z
        .strictObject({
            ...view,
            cursor: z.string().optional(),
            limit: z.int().min(1, 'limit is 1 or more').optional(),
            today: day.optional(),
        })
        .optional(),
})

// No `spec`: a file is of a saved report, whose name the log has
export const exportBodySchema = z.strictObject({
    reportId: z.string(),
    params: definition.params,
    query: definition.query,
    format: z.enum(['pdf', 'xlsx', 'csv'], 'The format is not pdf, xlsx or csv.'),
    options: z.strictObject({
        ...view,
        today: day,
        display: z
            .strictObject({
                divideBy1000: z.boolean(),
                withoutCents: z.boolean(),
                negative: z.enum(['minus', 'parens']),
                negativeRed: z.boolean(),
                hidden: z.array(z.string()),
            })
            .optional(),
    }),
    hour12: z.boolean(),
    zoneWords: z
        .string()
        .max(MOST_ZONE_WORDS, `zoneWords has at most ${MOST_ZONE_WORDS} characters`)
        .optional(),
})
export type ExportBody = z.infer<typeof exportBodySchema>

// An export and its message. The route checks the bounds of the message, with a text for each field
export const emailBodySchema = exportBodySchema.extend({
    to: z.array(z.string()),
    cc: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
})
export type EmailBody = z.infer<typeof emailBodySchema>

export const optionsBodySchema = z
    .strictObject({
        ...definition,
        param: z.string(),
        search: z
            .string()
            .max(MOST_SEARCH, `a search has at most ${MOST_SEARCH} characters`)
            .optional(),
        after: z.string().optional(),
        group: z.string().optional(),
        values: z
            .array(z.string())
            .max(MAX_CHOICE_VALUES, `a request labels at most ${MAX_CHOICE_VALUES} values`)
            .optional(),
        limit: z
            .int()
            .min(1, `limit is 1 to ${MAX_CHOICE_VALUES}`)
            .max(MAX_CHOICE_VALUES, `limit is 1 to ${MAX_CHOICE_VALUES}`)
            .optional(),
        today: day,
        zone: zone.optional(),
    })
    .refine(
        ({ values, search, group, after, limit }) => {
            const others = [search, group, after, limit]
            return values === undefined || others.every(other => other === undefined)
        },
        {
            path: ['values'],
            message: 'values are labelled alone, with no search, group, after or limit',
        }
    )

/** What a definition comes from, and what its formulas and sources read of the request. */
export interface DefinitionBody {
    readonly spec?: unknown
    readonly reportId?: string
    readonly params?: Readonly<Record<string, unknown>>
    readonly query?: Readonly<Record<string, string>>
}

const noObject = () =>
    new RouteRefused(400, 'invalid_request', 'The body of the request is a JSON object.')

function parsed(text: string): unknown {
    try {
        return JSON.parse(text)
    } catch {
        // Also for a text with too many levels, which ends the stack of the parser
        throw noObject()
    }
}

/** The body of the request, or a refusal with the path of the first wrong part. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    return bodyOf(await request.text(), schema)
}

/** `readBody` for a route with `stream`, where the server does not limit the body to 1 MiB. */
export async function readStreamedBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    // The throw also ends the stream of the body
    for await (const chunk of request.body ?? []) {
        size += chunk.length
        if (size > MOST_BODY_BYTES) {
            throw new RouteRefused(413, 'body_too_large', 'The request is too large.')
        }
        chunks.push(chunk)
    }
    return bodyOf(await new Blob(chunks).text(), schema)
}

function bodyOf<T>(text: string, schema: z.ZodType<T>): T {
    const body = parsed(text)
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw noObject()
    const read = schema.safeParse(body)
    if (read.success) return read.data
    const [issue] = read.error.issues
    if (!issue) throw noObject()
    const path = issue.path.map(String)
    if (issue.code === 'unrecognized_keys') {
        const key = issue.keys[0] ?? ''
        throw wrongPart([...path, key].join('.'), `the request has no part "${key}" here`)
    }
    throw wrongPart(path.join('.'), issue.message)
}
