import { EXACT_TITLE_FIRST, mergeRows } from '@tinycld/core/shared/internal/lib/search/merge-rows'
import { createWorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
import {
    type SearchAnswer,
    type SearchRequest,
    type SearchRow,
    searchAnswerSchema,
} from '@tinycld/core/shared/lib/search/types'

/** How long a search waits for its packages. */
export const SEARCH_TIMEOUT_MS = 5_000

const MAX_CALLS = 8

// The server permits 16 calls with no answer on one connection, and refuses the next one, also when it is of another
// screen. A call counts until it ends, and nothing can cancel it. So all searches share the places, and a call keeps its
// place after its search ended.
const inTurn = createWorkQueue(MAX_CALLS)

export interface SearchResult {
    rows: SearchRow[]
    /** The names of the packages that failed or did not answer in time. Their rows are not in `rows`. */
    failed: string[]
    /** The names of the packages that have more matches than they gave. */
    more: string[]
}

export interface SearchOptions {
    /** `connection.call`. */
    call: (name: string, args: unknown) => Promise<unknown>
    packages: readonly { name: string; order: number }[]
    request: SearchRequest
    /** Gets the result up to now, each time that a package ended and others still run. */
    onPart?: (result: SearchResult) => void
    /** Stops the search when a new one takes its place: it rejects, and `onPart` is not called again. */
    signal?: AbortSignal
}

/** Null is a package that failed. A package that still runs is not in the map. */
type Answers = ReadonlyMap<string, SearchAnswer | null>

function resultOf({ packages, request }: SearchOptions, answers: Answers): SearchResult {
    const parts = packages.map(({ name, order }) => ({ name, order, answer: answers.get(name) }))
    const exactTitle = EXACT_TITLE_FIRST ? request.include.join(' ') : undefined
    return {
        rows: mergeRows(
            parts.map(({ name, order, answer }) => ({ name, order, rows: answer?.rows ?? [] })),
            exactTitle
        ),
        failed: parts.flatMap(({ name, answer }) => (answer === null ? [name] : [])),
        more: parts.flatMap(({ name, answer }) => (answer?.more ? [name] : [])),
    }
}

/**
 * Asks the function `<package>.search` of each package, and puts their rows in one order. It does not reject for a
 * package that fails: `failed` names it, and the rows of the others are there.
 *
 *     const result = await runSearch({ call: connection.call, packages, request, signal })
 */
export function runSearch(options: SearchOptions): Promise<SearchResult> {
    const { call, packages, request, onPart, signal } = options
    return new Promise((resolve, reject) => {
        const answers = new Map<string, SearchAnswer | null>()
        // Takes the calls that still wait for a place out of the queue
        const ended = new AbortController()

        function end(): void {
            clearTimeout(timer)
            signal?.removeEventListener('abort', stop)
            ended.abort()
        }
        function fail(error: unknown): void {
            end()
            reject(error)
        }
        const stop = () => fail(new Error('The search was stopped'))
        function finish(): void {
            end()
            for (const { name } of packages) if (!answers.has(name)) answers.set(name, null)
            resolve(resultOf(options, answers))
        }
        async function ask(name: string): Promise<void> {
            const answer = await inTurn(ended.signal, () => call(`${name}.search`, request)).then(
                value => searchAnswerSchema.safeParse(value).data ?? null,
                () => null
            )
            if (ended.signal.aborted) return
            answers.set(name, answer)
            if (answers.size === packages.length) finish()
            else onPart?.(resultOf(options, answers))
        }

        const timer = setTimeout(finish, SEARCH_TIMEOUT_MS)
        signal?.addEventListener('abort', stop)
        if (signal?.aborted) stop()
        else if (packages.length === 0) finish()
        else for (const { name } of packages) ask(name).catch(fail)
    })
}
