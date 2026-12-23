import {
    runSearch,
    SEARCH_TIMEOUT_MS,
    type SearchResult,
} from '@tinycld/core/shared/internal/lib/search/run-search'
import type { SearchAnswer, SearchRequest } from '@tinycld/core/shared/lib/search/types'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const request: SearchRequest = { include: ['plan'], exclude: [], limit: 20 }
const packages = [
    { name: 'alpha', order: 1 },
    { name: 'beta', order: 2 },
]

const answerOf = (...dates: (number | null)[]): SearchAnswer => ({
    rows: dates.map(at => ({ id: String(at), title: 'Plan', at })),
    more: false,
})

interface HeldCall {
    name: string
    args: unknown
    answer: (value: unknown) => void
    fail: (error: Error) => void
}

const settled: HeldCall[] = []

/** Holds the calls: the test gives the answers. */
function holdCalls() {
    const calls: HeldCall[] = []
    const call = (name: string, args: unknown) =>
        new Promise<unknown>((answer, fail) => {
            const held = { name, args, answer, fail }
            calls.push(held)
            settled.push(held)
        })
    return { calls, call, named: (name: string) => calls.find(held => held.name === name) }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => void vi.useFakeTimers())

afterEach(async () => {
    // The searches share the places, so a call with no answer would keep one in the next test
    for (const held of settled.splice(0)) held.answer(null)
    await flush()
    expect(vi.getTimerCount()).toBe(0)
    vi.useRealTimers()
})

describe('the packages', () => {
    test('asks the function of each package with the request', async () => {
        const { call, calls } = holdCalls()
        const search = runSearch({ call, packages, request })
        await flush()
        expect(calls.map(({ name, args }) => [name, args])).toEqual([
            ['alpha.search', request],
            ['beta.search', request],
        ])
        for (const { answer } of calls) answer(answerOf())
        expect(await search).toEqual({ rows: [], failed: [], more: [] })
    })

    test('with no package there is an empty result', async () => {
        const { call } = holdCalls()
        expect(await runSearch({ call, packages: [], request })).toEqual({
            rows: [],
            failed: [],
            more: [],
        })
    })

    test('rows go from new to old over all packages', async () => {
        const call = async (name: string) =>
            name === 'alpha.search' ? answerOf(3, 1) : answerOf(2, null)
        const { rows } = await runSearch({ call, packages, request })
        expect(rows.map(({ package: pkg, at }) => [pkg, at])).toEqual([
            ['alpha', 3],
            ['beta', 2],
            ['alpha', 1],
            ['beta', null],
        ])
    })

    // The owner has not decided it yet: see `EXACT_TITLE_FIRST`
    test('an exact title does not go before a newer row', async () => {
        const rows = [
            { id: 'exact', title: 'plan', at: 1 },
            { id: 'newer', title: 'Plan of June', at: 2 },
        ]
        const call = async () => ({ rows, more: false })
        const result = await runSearch({ call, packages: packages.slice(0, 1), request })
        expect(result.rows.map(({ id }) => id)).toEqual(['newer', 'exact'])
    })

    test('names the packages with more rows, in the order of the packages', async () => {
        const { call, named } = holdCalls()
        const search = runSearch({ call, packages, request })
        await flush()
        named('beta.search')?.answer({ ...answerOf(1), more: true })
        await flush()
        named('alpha.search')?.answer({ ...answerOf(2), more: true })
        expect((await search).more).toEqual(['alpha', 'beta'])
    })
})

describe('a failure', () => {
    const failFor = (failing: string) => async (name: string) => {
        if (name === `${failing}.search`) throw new Error('refused')
        return answerOf(1)
    }

    test('a package that fails is named, and the others show', async () => {
        const result = await runSearch({ call: failFor('alpha'), packages, request })
        expect(result.rows.map(row => row.package)).toEqual(['beta'])
        expect(result.failed).toEqual(['alpha'])
    })

    test('a call that throws at once is a failure too', async () => {
        const call = (name: string) => {
            if (name === 'alpha.search') throw new Error('closed')
            return Promise.resolve(answerOf(1))
        }
        expect((await runSearch({ call, packages, request })).failed).toEqual(['alpha'])
    })

    test.each([
        ['no rows', { rows: null }],
        ['nothing', undefined],
        ['one bad row', { rows: [{ id: '1', title: 'Plan', at: 1 }, { id: '2' }], more: false }],
    ])('a malformed answer counts as a failure: %s', async (_name, malformed) => {
        const call = async (name: string) => (name === 'alpha.search' ? malformed : answerOf(1))
        const result = await runSearch({ call, packages, request })
        expect(result.failed).toEqual(['alpha'])
        expect(result.rows.map(row => row.package)).toEqual(['beta'])
    })

    test('an error of `onPart` ends the search with that error', async () => {
        const { call, named } = holdCalls()
        const onPart = () => {
            throw new Error('of the screen')
        }
        const search = runSearch({ call, packages, request, onPart })
        const ended = expect(search).rejects.toThrow('of the screen')
        await flush()
        named('beta.search')?.answer(answerOf(1))
        await ended
    })
})

describe('a slow package', () => {
    test('shows the fast packages before the slow one answers', async () => {
        const { call, named } = holdCalls()
        const onPart = vi.fn<(result: SearchResult) => void>()
        const search = runSearch({ call, packages, request, onPart })
        await flush()
        named('beta.search')?.answer(answerOf(2))
        await flush()
        expect(onPart.mock.calls).toEqual([
            [{ rows: [{ ...answerOf(2).rows[0], package: 'beta' }], failed: [], more: [] }],
        ])
        named('alpha.search')?.answer(answerOf(3))
        expect((await search).rows.map(({ at }) => at)).toEqual([3, 2])
        expect(onPart).toHaveBeenCalledTimes(1)
    })

    test('a package that does not answer is named after 5 s, and its late answer changes nothing', async () => {
        expect(SEARCH_TIMEOUT_MS).toBe(5_000)
        const { call, named } = holdCalls()
        const onPart = vi.fn()
        const ended = vi.fn<(result: SearchResult) => void>()
        void runSearch({ call, packages, request, onPart }).then(ended)
        await flush()
        named('beta.search')?.answer(answerOf(2))
        await vi.advanceTimersByTimeAsync(4_999)
        expect(ended).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1)
        const [[result] = []] = ended.mock.calls
        expect(result).toMatchObject({ rows: [{ package: 'beta' }], failed: ['alpha'] })

        named('alpha.search')?.answer(answerOf(3))
        await flush()
        expect(onPart).toHaveBeenCalledTimes(1)
        expect(result?.rows).toHaveLength(1)
        expect(result?.failed).toEqual(['alpha'])
    })
})

describe('the calls at one time', () => {
    const many = Array.from({ length: 10 }, (_, index) => ({ name: `p${index}`, order: index }))

    test('are 8 at most, and the others go when one ends', async () => {
        const { call, calls } = holdCalls()
        const search = runSearch({ call, packages: many, request })
        await flush()
        expect(calls).toHaveLength(8)
        calls[3]?.answer(answerOf(1))
        await flush()
        expect(calls).toHaveLength(9)
        // A failure gives its place too
        calls[0]?.fail(new Error('refused'))
        await flush()
        expect(calls).toHaveLength(10)
        for (const { answer } of calls) answer(answerOf(1))
        const { rows, failed } = await search
        expect([rows.length, failed]).toEqual([9, ['p0']])
    })

    test('a package that got no turn in 5 s is named, and is not asked later', async () => {
        const { call, calls } = holdCalls()
        const search = runSearch({ call, packages: many, request })
        await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
        expect((await search).failed).toEqual(many.map(({ name }) => name))
        for (const { answer } of calls) answer(answerOf(1))
        await flush()
        expect(calls).toHaveLength(8)
    })

    // The server counts a call until it ends, also when nobody waits for its answer
    test('are 8 at most over two searches', async () => {
        const first = holdCalls()
        const second = holdCalls()
        const controller = new AbortController()
        const { signal } = controller
        const old = runSearch({ call: first.call, packages: many, request, signal })
        const stopped = expect(old).rejects.toThrow('The search was stopped')
        await flush()
        controller.abort()
        await stopped
        const search = runSearch({ call: second.call, packages, request })
        await flush()
        expect([first.calls.length, second.calls.length]).toEqual([8, 0])

        first.calls[0]?.answer(answerOf(1))
        first.calls[1]?.answer(answerOf(1))
        await flush()
        // Not the two of the old search that still waited
        expect([first.calls.length, second.calls.length]).toEqual([8, 2])
        for (const { answer } of second.calls) answer(answerOf(5))
        expect((await search).rows.map(({ at }) => at)).toEqual([5, 5])
    })
})

describe('a new search before the old one ended', () => {
    test('an answer of the old search does not change the new one', async () => {
        const first = holdCalls()
        const second = holdCalls()
        const onOldPart = vi.fn()
        const onPart = vi.fn<(result: SearchResult) => void>()
        const controller = new AbortController()
        const { signal } = controller
        const old = runSearch({ call: first.call, packages, request, signal, onPart: onOldPart })
        const stopped = expect(old).rejects.toThrow('The search was stopped')
        await flush()
        controller.abort()
        await stopped
        const search = runSearch({ call: second.call, packages, request, onPart })
        await flush()

        second.named('alpha.search')?.answer(answerOf(2))
        await flush()
        for (const { answer } of first.calls) answer(answerOf(9))
        await flush()
        expect(onOldPart).not.toHaveBeenCalled()
        second.named('beta.search')?.answer(answerOf(1))
        expect((await search).rows.map(({ at }) => at)).toEqual([2, 1])
        expect(onPart).toHaveBeenCalledTimes(1)
    })

    test('a search that is stopped before its start asks nobody', async () => {
        const { call, calls } = holdCalls()
        const signal = AbortSignal.abort()
        await expect(runSearch({ call, packages, request, signal })).rejects.toThrow(
            'The search was stopped'
        )
        await flush()
        expect(calls).toHaveLength(0)
    })
})
