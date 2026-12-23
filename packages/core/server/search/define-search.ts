import type { ReadDb, RpcContext, User, UserDb } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { cleanTerms } from '@tinycld/core/server/internal/search/clean-term'
import { searchText } from '@tinycld/core/server/search/search-text'
import {
    type SearchAnswer,
    type SearchRequest,
    type SourceRow,
    searchAnswerSchema,
} from '@tinycld/core/shared/lib/search/types'
import { z } from 'zod'

const MAX_TERMS = 16
// The limit of Ferrobase for the text of a search, with the quotes and the spaces of `searchText`
const MAX_TEXT_BYTES = 256
const MAX_LIMIT = 100
const DEFAULT_LIMIT = 20

/** The package's own objects of `ferrobase:server`. */
export interface SearchServer {
    rpc: {
        define(
            name: `${string}.search`,
            run: (args: unknown, ctx: RpcContext) => Promise<SearchAnswer>,
            options: { readonly scope: 'read' }
        ): unknown
    }
    log: { error(context: string, message: string, extra: Record<string, unknown>): void }
    reject(code: string, message: string): Error
}

/**
 * Finds the rows of a request, the newest first. It asks for `limit + 1` rows, so that the search knows if there are more.
 * `db` has the rules of the caller.
 */
export type RunSearch = (
    request: SearchRequest,
    ctx: { user: User; db: UserDb & ReadDb }
) => Promise<SourceRow[]>

// A text has at least as many bytes as its length, so this refuses a very long term before any work on it
const termsSchema = z.array(z.string().max(MAX_TEXT_BYTES)).max(MAX_TERMS)

const requestSchema = z
    .object({
        include: termsSchema,
        exclude: termsSchema,
        limit: z.int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT),
    })
    .refine(({ include, exclude }) => {
        const count = include.length + exclude.length
        return count >= 1 && count <= MAX_TERMS
    })
    .transform(({ include, exclude, limit }) => ({
        include: cleanTerms(include),
        exclude: cleanTerms(exclude),
        limit,
    }))
    .refine(request => new TextEncoder().encode(searchText(request)).length <= MAX_TEXT_BYTES)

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

    async function rowsOf(request: SearchRequest, { user, db }: RpcContext) {
        try {
            // Not the full context: it has `admin`, and a search with it would show rows that the caller cannot read
            const rows = await run(request, { user, db })
            return { rows: rows.slice(0, request.limit), more: rows.length > request.limit }
        } catch (error) {
            throw failed('the search of a package failed', kindOfError(error))
        }
    }

    rpc.define(
        `${name}.search`,
        async (args, ctx) => {
            const { data: request } = requestSchema.safeParse(args)
            if (!request) {
                throw reject('bad_search', 'This search is too long. Use fewer or shorter words.')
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
