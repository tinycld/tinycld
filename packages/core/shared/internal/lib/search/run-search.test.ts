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

/** The reason of a signal whose caller gave none. `isCancelled` of the client knows it by this name. */
const ABORTED = { name: 'AbortError' }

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
        expect(await search).toEqual({ rows: [], failed: [], tooMany: [], more: [] })
    })

    // Half of a surrogate pair has no form in UTF-8: the server refuses the message, and each package would fail
    const HALF_PAIR = String.fromCharCode(0xd83e)

    test('sends only text that the server can read', async () => {
        const call = vi.fn(async () => answerOf())
        const include = [`plan${HALF_PAIR}`, HALF_PAIR]
        await runSearch({
            call,
            packages,
            request: { include, exclude: [`${HALF_PAIR}a`], limit: 5 },
        })
        const sent = { include: ['plan'], exclude: ['a'], limit: 5 }
        expect(call.mock.calls).toEqual([
            ['alpha.search', sent],
            ['beta.search', sent],
        ])
    })

    test.each([
        ['no term is left', [HALF_PAIR], [HALF_PAIR]],
        ['there are only excluded terms', [], ['draft']],
        ['only the excluded terms are left', [HALF_PAIR], ['draft']],
    ])('asks no package when %s', async (_case, include, exclude) => {
        const call = vi.fn(async () => answerOf(1))
        const onFailure = vi.fn()
        const nothing = { include, exclude, limit: 20 }
        expect(await runSearch({ call, packages, request: nothing, onFailure })).toEqual({
            rows: [],
            failed: [],
            tooMany: [],
            more: [],
        })
        expect(call).not.toHaveBeenCalled()
        expect(onFailure).not.toHaveBeenCalled()
    })

    test('with no package there is an empty result', async () => {
        const { call } = holdCalls()
        expect(await runSearch({ call, packages: [], request })).toEqual({
            rows: [],
            failed: [],
            tooMany: [],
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

    test('a refusal of a text with too many matches is no failure', async () => {
        const refusal = Object.assign(new Error('too much'), {
            code: 'rejected',
            reason: 'too_many_matches',
        })
        const call = async (name: string) => {
            if (name === 'alpha.search') throw refusal
            return answerOf(1)
        }
        const onFailure = vi.fn()
        const result = await runSearch({ call, packages, request, onFailure })
        expect(result).toMatchObject({ failed: [], tooMany: ['alpha'], rows: [{ id: '1' }] })
        expect(onFailure).not.toHaveBeenCalled()
    })

    test('each other refusal is a failure', async () => {
        const refusal = Object.assign(new Error('failed'), {
            code: 'rejected',
            reason: 'search_failed',
        })
        const call = async (name: string) => {
            if (name === 'alpha.search') throw refusal
            return answerOf(1)
        }
        const result = await runSearch({ call, packages, request })
        expect(result).toMatchObject({ failed: ['alpha'], tooMany: [] })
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

    describe('`onFailure`', () => {
        const secret: SearchRequest = { include: ['private-text'], exclude: [], limit: 20 }
        const failuresOf = async (call: (name: string) => Promise<unknown>) => {
            const onFailure = vi.fn<(name: string, error: unknown) => void>()
            const search = runSearch({ call, packages, request: secret, onFailure })
            await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
            expect((await search).failed).toEqual(['alpha'])
            expect(onFailure).toHaveBeenCalledTimes(1)
            const [name, error] = onFailure.mock.calls[0] ?? []
            expect(name).toBe('alpha')
            return error
        }

        test('gets the error of the call', async () => {
            const refused = new Error('refused')
            const call = async (name: string) => {
                if (name === 'alpha.search') throw refused
                return answerOf(1)
            }
            expect(await failuresOf(call)).toBe(refused)
        })

        test('gets the place of the fault in a malformed answer, and not its content', async () => {
            const rows = [{ id: '1', title: 'private-title', at: 'private-date' }]
            const call = async (name: string) =>
                name === 'alpha.search' ? { rows, more: false } : answerOf(1)
            const error = await failuresOf(call)
            expect(error).toMatchObject({
                message: expect.stringContaining('alpha.search gave a malformed answer: rows.0.at'),
            })
            expect(String(error)).not.toContain('private')
        })

        test('gets the time-out, and nothing for the late answer', async () => {
            const { call: hold, calls } = holdCalls()
            const call = (name: string) =>
                name === 'alpha.search' ? hold(name, null) : Promise.resolve(answerOf(1))
            const error = await failuresOf(call)
            expect(error).toMatchObject({ message: 'alpha.search did not answer in 5000 ms' })
            calls[0]?.fail(new Error('late'))
            await flush()
        })

        test('gets nothing when the search is stopped', async () => {
            const { call, calls } = holdCalls()
            const onFailure = vi.fn()
            const controller = new AbortController()
            const { signal } = controller
            const search = runSearch({ call, packages, request, signal, onFailure })
            const stopped = expect(search).rejects.toMatchObject(ABORTED)
            await flush()
            controller.abort()
            await stopped
            for (const { fail } of calls) fail(new Error('late'))
            await flush()
            expect(onFailure).not.toHaveBeenCalled()
        })

        test('ends the search with its own error, also at the time-out', async () => {
            const { call } = holdCalls()
            const onFailure = () => {
                throw new Error('of the screen')
            }
            const search = runSearch({ call, packages, request, onFailure })
            const ended = expect(search).rejects.toThrow('of the screen')
            await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
            await ended
        })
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
        const rows = [{ ...answerOf(2).rows[0], package: 'beta' }]
        expect(onPart.mock.calls).toEqual([[{ rows, failed: [], tooMany: [], more: [] }]])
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

    test('the error of a package tells if its call started', async () => {
        const { call } = holdCalls()
        const texts: string[] = []
        const onFailure = (_name: string, error: unknown) => void texts.push(String(error))
        const search = runSearch({ call, packages: many, request, onFailure })
        await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
        await search
        expect(texts).toEqual([
            ...many
                .slice(0, 8)
                .map(({ name }) => `Error: ${name}.search did not answer in 5000 ms`),
            'Error: p8.search was not called: no place was free in 5000 ms',
            'Error: p9.search was not called: no place was free in 5000 ms',
        ])
    })

    // The server counts a call until it ends, also when nobody waits for its answer
    test('are 8 at most over two searches', async () => {
        const first = holdCalls()
        const second = holdCalls()
        const controller = new AbortController()
        const { signal } = controller
        const old = runSearch({ call: first.call, packages: many, request, signal })
        const stopped = expect(old).rejects.toMatchObject(ABORTED)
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

    test('a package that hangs does not stop the others in later searches', async () => {
        const { call: hang, calls: hanging } = holdCalls()
        const call = (name: string, args: unknown) =>
            name === 'alpha.search' ? hang(name, args) : Promise.resolve(answerOf(1))
        for (let count = 0; count < 10; count++) {
            const controller = new AbortController()
            const old = runSearch({ call, packages, request, signal: controller.signal })
            const stopped = expect(old).rejects.toMatchObject(ABORTED)
            await flush()
            controller.abort()
            await stopped
        }
        expect(hanging).toHaveLength(2)

        const search = runSearch({ call, packages, request })
        await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
        const { rows, failed } = await search
        expect(rows.map(row => row.package)).toEqual(['beta'])
        expect(failed).toEqual(['alpha'])

        // The searches that ended left no call behind in the queue
        for (const { answer } of hanging) answer(answerOf(1))
        await flush()
        expect(hanging).toHaveLength(2)
    })

    test('a call that waits for its own package holds no place of the others', async () => {
        const { call: hang, calls: hanging } = holdCalls()
        const call = (name: string, args: unknown) =>
            name === 'alpha.search' ? hang(name, args) : Promise.resolve(answerOf(1))
        const onPart = vi.fn()
        const searches = Array.from({ length: 10 }, () =>
            runSearch({ call, packages, request, onPart })
        )
        await flush()
        // Before the time-out, because the end of a search gives its places back
        expect([hanging.length, onPart.mock.calls.length]).toEqual([2, 10])
        await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS)
        for (const { failed } of await Promise.all(searches)) expect(failed).toEqual(['alpha'])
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
        const stopped = expect(old).rejects.toMatchObject(ABORTED)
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
        const reason = new Error('of the caller')
        const signal = AbortSignal.abort(reason)
        await expect(runSearch({ call, packages, request, signal })).rejects.toBe(reason)
        await flush()
        expect(calls).toHaveLength(0)
    })
})
