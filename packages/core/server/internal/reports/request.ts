// The body of a request to the routes that run a report. Only these routes load this file: its schemas take memory.
import { RouteRefused, wrongPart } from '@tinycld/core/server/internal/reports/answers'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import { MAX_CHOICE_VALUES } from '@tinycld/core/shared/internal/reports/params'
import { zoneProblem } from '@tinycld/core/shared/internal/reports/zone'

const MOST_SEARCH = 200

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

export const runBodySchema = z.strictObject({
    ...definition,
    options: z
        .strictObject({
            expand: groupKeys.optional(),
            expandAll: z.boolean().optional(),
            collapse: groupKeys.optional(),
            cursor: z.string().optional(),
            limit: z.int().min(1, 'limit is 1 or more').optional(),
            sort: z
                .array(z.strictObject({ col: z.string(), dir: z.string().optional() }))
                .optional(),
            today: day.optional(),
            zone: zone.optional(),
        })
        .optional(),
})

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
    } catch (error) {
        rethrowIfMemoryEnded(error)
        // Also for a text with too many levels, which ends the stack of the parser
        throw noObject()
    }
}

/** The body of the request, or a refusal with the path of the first wrong part. */
export async function readBody<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    const body = parsed(await request.text())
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
