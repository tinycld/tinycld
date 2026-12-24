import { cleanTerms } from '@tinycld/core/shared/internal/lib/search/clean-term'
import { EXACT_TITLE_FIRST, mergeRows } from '@tinycld/core/shared/internal/lib/search/merge-rows'
import { createWorkQueue, type WorkQueue } from '@tinycld/core/shared/internal/lib/work-queue'
import {
    type SearchAnswer,
    type SearchRequest,
    type SearchRow,
    searchAnswerSchema,
} from '@tinycld/core/shared/lib/search/types'

/** How long a search waits for its packages. */
export const SEARCH_TIMEOUT_MS = 5_000

const MAX_CALLS = 8
const MAX_CALLS_OF_PACKAGE = 2

// The server permits 16 calls with no answer on one connection, and refuses the next one, also when it is of another
// screen. A call counts until it ends, and nothing can cancel it. So all searches share the places, and a call keeps its
// place after its search ended.
const inTurn = createWorkQueue(MAX_CALLS)

// Without a limit of its own, a package that hangs takes one more place at each new text, until no package gets one.
// What is left: four packages that hang can still fill the 8 places, until the server ends their calls.
const queues = new Map<string, WorkQueue>()

function queueOf(name: string): WorkQueue {
    const queue = queues.get(name) ?? createWorkQueue(MAX_CALLS_OF_PACKAGE)
    queues.set(name, queue)
    return queue
}

export interface SearchResult {
    rows: SearchRow[]
    /** The names of the packages that failed or did not answer in time. Their rows are not in `rows`. */
    failed: string[]
    /** The names of the packages that refused the text because it has too many matches. It is no failure. */
    tooMany: string[]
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
    /**
     * Gets the cause for each package in `failed`, for the log: the error of the call, or an error of the search for a
     * malformed answer and for the time-out. An error of the search has no text of the user and no content of a row. The
     * message of an error of a call can contain a value, so log the error with `logFailure`, which leaves it out.
     */
    onFailure?: (name: string, error: unknown) => void
    /**
     * Stops the search when a new one takes its place. It then rejects with the reason of the signal, and `onPart` and
     * `onFailure` are not called again.
     */
    signal?: AbortSignal
}

type Outcome = SearchAnswer | 'failed' | 'tooMany'

/** A package that still runs is not in the map. */
type Answers = ReadonlyMap<string, Outcome>

/** The refusal of `defineSearch`. Not `instanceof`: the server uses this module too, and it has another class. */
const isTooMany = (error: unknown): boolean =>
    error instanceof Error &&
    'code' in error &&
    'reason' in error &&
    error.code === 'rejected' &&
    error.reason === 'too_many_matches'

/** `include` has the terms that the packages got. */
function resultOf(
    packages: SearchOptions['packages'],
    include: readonly string[],
    answers: Answers
): SearchResult {
    const parts = packages.map(({ name, order }) => {
        const outcome = answers.get(name)
        const answer = typeof outcome === 'object' ? outcome : undefined
        return { name, order, outcome, rows: answer?.rows ?? [], hasMore: answer?.more === true }
    })
    const exactTitle = EXACT_TITLE_FIRST ? include.join(' ') : undefined
    const namesOf = (isIn: (part: (typeof parts)[number]) => boolean) =>
        parts.filter(isIn).map(({ name }) => name)
    return {
        rows: mergeRows(parts, exactTitle),
        failed: namesOf(({ outcome }) => outcome === 'failed'),
        tooMany: namesOf(({ outcome }) => outcome === 'tooMany'),
        more: namesOf(({ hasMore }) => hasMore),
    }
}

function answerOf(name: string, value: unknown): SearchAnswer {
    const { data, error } = searchAnswerSchema.safeParse(value)
    if (data) return data
    // Only the place: the error of zod is not made for a log
    const places = error.issues.map(({ path }) => path.join('.') || 'the answer')
    throw new Error(`${name}.search gave a malformed answer: ${places.join(', ')}`)
}

/**
 * Asks the function `<package>.search` of each package, and puts their rows in one order. It does not reject for a
 * package that fails: `failed` or `tooMany` names it, and the rows of the others are there. A request with no term to
 * find gives an empty result, and no package gets a call.
 *
 *     const call = (name: string, args: unknown) => connection.call(name, args)
 *     const result = await runSearch({ call, packages, request, signal })
 */
export function runSearch(options: SearchOptions): Promise<SearchResult> {
    const { call, packages, request, onPart, onFailure, signal } = options
    // The server cannot read a message with half of a surrogate pair, and then each package would fail
    const sent: SearchRequest = {
        include: cleanTerms(request.include),
        exclude: cleanTerms(request.exclude),
        limit: request.limit,
    }
    // An excluded term takes rows away and finds none
    const hasTerms = sent.include.length > 0
    return new Promise((resolve, reject) => {
        const answers = new Map<string, Outcome>()
        const resultNow = () => resultOf(packages, sent.include, answers)
        const called = new Set<string>()
        // Takes the calls that still wait for a place out of both queues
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
        const stop = () => fail(signal?.reason)
        function finish(): void {
            end()
            resolve(resultNow())
        }
        function noteFailure(name: string, error: unknown): void {
            answers.set(name, 'failed')
            onFailure?.(name, error)
        }
        function endAtLimit(): void {
            try {
                for (const { name } of packages) {
                    if (answers.has(name)) continue
                    // A package that was not called is not the slow one
                    const text = called.has(name)
                        ? `did not answer in ${SEARCH_TIMEOUT_MS} ms`
                        : `was not called: no place was free in ${SEARCH_TIMEOUT_MS} ms`
                    noteFailure(name, new Error(`${name}.search ${text}`))
                }
                finish()
            } catch (error) {
                fail(error)
            }
        }
        // The wait for the package is outside, so that it holds no place of the others
        const callInTurn = (name: string) =>
            queueOf(name)(ended.signal, () =>
                inTurn(ended.signal, () => {
                    called.add(name)
                    return call(`${name}.search`, sent)
                })
            )
        async function ask(name: string): Promise<void> {
            const outcome = await callInTurn(name)
                .then(value => ({ answer: answerOf(name, value) }))
                .catch((error: unknown) => ({ error }))
            if (ended.signal.aborted) return
            if ('answer' in outcome) answers.set(name, outcome.answer)
            else if (isTooMany(outcome.error)) answers.set(name, 'tooMany')
            else noteFailure(name, outcome.error)
            if (answers.size === packages.length) finish()
            else onPart?.(resultNow())
        }

        const timer = setTimeout(endAtLimit, SEARCH_TIMEOUT_MS)
        signal?.addEventListener('abort', stop)
        if (signal?.aborted) stop()
        else if (packages.length === 0 || !hasTerms) finish()
        else for (const { name } of packages) ask(name).catch(fail)
    })
}
