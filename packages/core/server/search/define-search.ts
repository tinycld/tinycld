import type { ReadDb, RpcContext, User } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { cleanTerms } from '@tinycld/core/shared/internal/lib/search/clean-term'
import { isInSearchLimits, MAX_SEARCH_TERMS } from '@tinycld/core/shared/lib/search/request-limits'
import {
    type SearchAnswer,
    type SearchRequest,
    type SourceRow,
    searchAnswerSchema,
} from '@tinycld/core/shared/lib/search/types'
import { z } from 'zod'

const MAX_LIMIT = 100
const DEFAULT_LIMIT = 20

/** What a search uses of the context of a call. */
type CallerContext = Pick<RpcContext, 'user' | 'db'>

/** The package's own objects of `ferrobase:server`. */
export interface SearchServer {
    rpc: {
        define(
            name: `${string}.search`,
            run: (args: unknown, ctx: CallerContext) => Promise<SearchAnswer>,
            options: { readonly scope: 'read' }
        ): unknown
    }
    log: { error(context: string, message: string, extra: Record<string, unknown>): void }
    reject(code: string, message: string): Error
}

/**
 * Finds the rows of a request, the newest first. It asks for `limit + 1` rows, so that the search knows if there are more.
 *
 * `db` has the rules of the caller for each read. Its type has only reads, because a search does not write. Only the type
 * says this: the object is the full `db` of the call, whose writes also have the rules of the caller.
 */
export type RunSearch = (
    request: SearchRequest,
    ctx: { user: User; db: ReadDb }
) => Promise<SourceRow[]>

const requestSchema = z
    .object({
        // A longer list ends here, before the check below makes one list of both
        include: z.array(z.string()).max(MAX_SEARCH_TERMS),
        exclude: z.array(z.string()).max(MAX_SEARCH_TERMS),
        limit: z.int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
    })
    .refine(isInSearchLimits)
    .transform(({ include, exclude, limit }) => ({
        include: cleanTerms(include),
        exclude: cleanTerms(exclude),
        limit,
    }))

/**
 * Defines the function `<name>.search`, which the search of the app calls. `name` is the name of the package. Call it one
 * time in the server entry of the package:
 *
 *     defineSearch({ rpc, log, reject }, 'widgets', async (request, { db }) => …)
 *
 * `run` gets terms with no quote, no hyphen at the start and no empty term, and at least one included term.
 */
export function defineSearch(
    { rpc, log, reject }: SearchServer,
    name: string,
    run: RunSearch
): void {
    // The log gets no value: the text of an error and a row can have the words of the user or the content of a record
    function failed(message: string, extra: Record<string, unknown>): Error {
        log.error('search', message, { package: name, ...extra })
        return reject('search_failed', 'The search failed. Try again.')
    }

    async function rowsOf(request: SearchRequest, { user, db }: CallerContext) {
        try {
            // Not the full context: it has `admin`, and a search with it would show rows that the caller cannot read
            const rows = await run(request, { user, db })
            return { rows: rows.slice(0, request.limit), more: rows.length > request.limit }
        } catch (error) {
            const kind = kindOfError(error)
            // The text of the user is the cause: a word in very many records. So it is no fault for the log
            if (kind.code === 'too_many_rows') {
                throw reject(
                    'too_many_matches',
                    'This search finds too much. Use more words, or rarer words.'
                )
            }
            throw failed('the search of a package failed', kind)
        }
    }

    rpc.define(
        `${name}.search`,
        async (args, ctx) => {
            const { data: request } = requestSchema.safeParse(args)
            if (!request) {
                throw reject(
                    'bad_search',
                    `This search is not valid. Use 1 to ${MAX_SEARCH_TERMS} short words.`
                )
            }
            if (request.include.length === 0) return { rows: [], more: false }
            const { data, error } = searchAnswerSchema.safeParse(await rowsOf(request, ctx))
            if (data) return data
            throw failed('the search of a package gave a malformed row', {
                // Such as `rows.1.title`. What is below can be a key that the package made from content
                places: error.issues.map(({ path }) => path.slice(0, 3).join('.')).slice(0, 10),
            })
        },
        { scope: 'read' }
    )
}
