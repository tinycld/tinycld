// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { act, cleanup, renderHook } from '@testing-library/react'
import {
    useAreAppsKnown,
    useOpenPackages,
    usePackageGate,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { START_WAIT_MS, useStartWaitClock } from '@tinycld/core/client/internal/lib/start-wait'
import { usePackageTermsPromptStore } from '@tinycld/core/client/internal/lib/stores/package-terms-prompt-store'
import {
    retryMissingTerms,
    usePackageTermsList,
    useTermsDecision,
    useTermsFacts,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { useTermsPrompt } from '@tinycld/core/client/internal/lib/terms/use-terms-prompt'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import schema from '@tinycld/core/schema'
import { addPage, makeScratchApp, type ScratchApp } from '@tinycld/core/server/internal/scratch-app'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

// The server keeps each decision, so a test that accepts has a name of its own
const NAMES = vi.hoisted(() => [
    ...['shop', 'stock', 'tools', 'cogs', 'forge', 'depot'],
    ...['vault', 'attic', 'yard', 'cellar'],
])
const given = vi.hoisted(() => ({ terms: [] as { package: string; load: () => unknown }[] }))

const loadAppAgain = vi.hoisted(() => vi.fn())
vi.mock('@tinycld/core/client/internal/lib/app-updates', () => ({ loadAppAgain }))

vi.mock('ferrobase:packages', () => {
    const packages = NAMES.map(name => ({
        name,
        version: '1.0.0',
        mount: `/${name}`,
        nav: { label: name.toUpperCase(), icon: 'box', order: 1 },
        settings: [],
        help: [],
    }))
    return { packages, slot: (name: string) => (name === 'core.terms' ? given.terms : []) }
})

const SERVER = `
import { provideTerms } from '@tinycld/core/server/terms/registry'
for (const name of ${JSON.stringify(NAMES)}) provideTerms(name, { version: '2' })
`

let app: ScratchApp
let server: TestServer

beforeAll(async () => {
    app = makeScratchApp({ 'server/index.ts': SERVER })
    addPage(app)
    server = await startServer({ app: app.dir, env: 'test', binary: app.binary })
})
afterAll(async () => {
    await server?.stop()
    app?.remove()
})

let notices: ErrorNotice[]
let stopNotices: () => void

beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    cleanup()
    stopNotices()
    given.terms = []
    // The app has one build, and each test here is another one
    publicQueryClient.clear()
    usePackageTermsPromptStore.setState({ hasPrompted: false })
    loadAppAgain.mockClear()
})

const termsOf = (
    name: string,
    load: () => unknown = () => ({ version: '2', body: 'You agree.' })
) => ({
    package: name,
    load: async () => ({ default: await load() }),
})

const nameOf = (name: string) => name
const ACCEPT = { version: '2', decision: 'accepted' } as const
const DECLINE = { version: '2', decision: 'declined' } as const

type Subscribe = Db['connection']['subscribe']
type Row = Parameters<Parameters<Subscribe>[2]['onInsert']>[0]

async function openTerms(
    role: 'owner' | 'admin' | 'member',
    name: string,
    /** Replaces the read of the decisions. `read` is the real one. */
    readDecisions = (read: Subscribe, ...args: Parameters<Subscribe>) => read(...args)
) {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const read = db.connection.subscribe.bind(db.connection)
    const subscribe = vi
        .spyOn(db.connection, 'subscribe')
        .mockImplementation((...args) =>
            args[0] === 'core/terms_decisions' ? readDecisions(read, ...args) : read(...args)
        )
    const write = vi.spyOn(db.connection, 'write')
    const onDecided = vi.fn()
    const gates: string[] = []
    const states: (string | undefined)[] = []
    const prompts: ReturnType<typeof useTermsPrompt>[] = []
    let hasOpened = false
    const view = renderLiveHook(
        () => {
            const gate = usePackageGate(name)
            const open = useOpenPackages(NAMES, nameOf)
            const prompt = useTermsPrompt()
            // A page of the app mounts in the first render that has it open, also when the next one closes it
            hasOpened ||= gate === 'open' || open.includes(name)
            gates.push(gate)
            prompts.push(prompt)
            const list = usePackageTermsList()
            states.push(list.entries.find(entry => entry.package === name)?.state)
            return {
                ...list,
                ...useTermsDecision({ onDecided }),
                facts: useTermsFacts(),
                setHidden: useHiddenApps().setHidden,
                gate,
                open,
                prompt,
                areAppsKnown: useAreAppsKnown(),
            }
        },
        { db }
    )
    /** The filters of the reads of the decisions. */
    const reads = () =>
        subscribe.mock.calls
            .filter(([address]) => address === 'core/terms_decisions')
            .map(([, query]) => JSON.stringify(query))
    /** True when one render, the present one or an earlier one, had the app open. */
    const wasOpen = () => hasOpened
    return { ...view, db, subscribe, write, onDecided, reads, wasOpen, gates, states, prompts }
}

/** Each read of the decisions fails until `mend`. */
function brokenReads() {
    let isBroken = true
    const read = (real: Subscribe, ...args: Parameters<Subscribe>) => {
        if (!isBroken) return real(...args)
        const [, , { onError }] = args
        queueMicrotask(() => onError?.(new FerrobaseError('invalid_query', 'No')))
        return () => {}
    }
    const mend = () => {
        isBroken = false
    }
    return { read, mend }
}

/** The app loses the decisions that it had. No public call does it: it is a broken rule of the store itself. */
function loseDecisions(db: Db): void {
    const rows = db.context.collection({ package: 'core', collection: schema.terms_decisions })
    rows._lifecycle.crash(new Error('broken'))
}

/** A promise that the test ends. */
function hold() {
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
    return { held, release }
}

const WITHOUT_DEPOT = NAMES.filter(name => name !== 'depot')
/** The hidden apps are known, and only the state of the terms is not. The apps with no terms do not wait for it. */
const isOnlyDepotUnknown = ({ gate, open }: { gate: string; open: string[] }) =>
    expect({ gate, open }).toEqual({ gate: 'loading', open: WITHOUT_DEPOT })

describe('while the state of the terms is not known, the app is closed in each render', () => {
    test('when the text does not come', async () => {
        const { held, release } = hold()
        given.terms = [termsOf('depot', () => held.then(() => ({ version: '2', body: 'Yes.' })))]
        const member = await openTerms('member', 'depot')
        await member.until(isOnlyDepotUnknown)
        expect(member.result.current.isReady).toBe(false)
        await member.until(
            ({ gate }) => expect(gate).toBe('terms'),
            async () => release()
        )
        expect(member.wasOpen()).toBe(false)
    })

    test('when the decisions do not come', async () => {
        given.terms = [termsOf('depot')]
        const { held, release } = hold()
        const member = await openTerms('member', 'depot', (read, ...args) => {
            let end = () => {}
            let hasEnded = false
            void held.then(() => {
                if (!hasEnded) end = read(...args)
            })
            return () => {
                hasEnded = true
                end()
            }
        })
        await member.until(isOnlyDepotUnknown)
        // The text is there, so only the decisions are missing
        await member.until(({ entries }) => expect(entries).toHaveLength(1))
        expect(member.result.current).toMatchObject({ gate: 'loading', isReady: false })
        await member.until(
            ({ gate }) => expect(gate).toBe('terms'),
            async () => release()
        )
        expect(member.wasOpen()).toBe(false)
    })

    test('when the read of the decisions fails', async () => {
        given.terms = [termsOf('depot')]
        const member = await openTerms('member', 'depot', (_read, _address, _query, handlers) => {
            queueMicrotask(() => handlers.onError?.(new FerrobaseError('invalid_query', 'No')))
            return () => {}
        })
        await member.until(isOnlyDepotUnknown)
        // The start page does not wait for a read that failed
        await member.until(({ areAppsKnown }) => expect(areAppsKnown).toBe(true))
        expect(member.result.current.gate).toBe('loading')
        expect(member.wasOpen()).toBe(false)
    })
})

test('the start page waits for the terms, but only for the time of the start', async () => {
    given.terms = [termsOf('depot', () => hold().held)]
    const member = await openTerms('member', 'depot')
    await member.until(isOnlyDepotUnknown)
    expect(member.result.current.areAppsKnown).toBe(false)

    // Only now: the connection needs the real timers
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => {
        vi.useRealTimers()
    })
    renderHook(useStartWaitClock)
    act(() => vi.advanceTimersByTime(START_WAIT_MS - 1))
    expect(member.result.current.areAppsKnown).toBe(false)
    act(() => vi.advanceTimersByTime(1))
    expect(member.result.current.areAppsKnown).toBe(true)
    isOnlyDepotUnknown(member.result.current)
    expect(member.wasOpen()).toBe(false)
})

test('an acceptance of the owner opens the app for each user', async () => {
    given.terms = [termsOf('shop')]
    const member = await openTerms('member', 'shop')
    await member.until(({ gate }) => expect(gate).toBe('terms'))
    expect(member.result.current.open).toEqual(NAMES.filter(name => name !== 'shop'))
    const text = { package: 'shop', name: 'SHOP', version: '2', body: 'You agree.' }
    const pending = { ...text, state: 'pending' }
    await member.until(({ isReady }) => expect(isReady).toBe(true))
    expect(member.result.current.entries).toEqual([{ ...pending, isDeclined: false }])

    const owner = await openTerms('owner', 'shop')
    await owner.until(({ gate }) => expect(gate).toBe('terms'))
    expect([member.wasOpen(), owner.wasOpen()]).toEqual([false, false])
    act(() => owner.result.current.decide({ package: 'shop', ...ACCEPT }))
    await member.until(({ gate }) => expect(gate).toBe('open'))
    await owner.until(({ gate }) => expect(gate).toBe('open'))
    expect(member.result.current.open).toEqual(NAMES)
    expect(member.result.current.entries).toMatchObject([{ state: 'accepted' }])
    await vi.waitFor(() => expect(owner.onDecided).toHaveBeenCalledOnce())
    expect(notices).toEqual([])
})

test('the app stays closed until the server took the acceptance', async () => {
    given.terms = [termsOf('stock')]
    const owner = await openTerms('owner', 'stock')
    await owner.until(({ gate }) => expect(gate).toBe('terms'))
    const { held, release } = hold()
    owner.write.mockRestore()
    const original = owner.db.connection.write.bind(owner.db.connection)
    const write = vi
        .spyOn(owner.db.connection, 'write')
        .mockImplementation((...args) => held.then(() => original(...args)))
    act(() => owner.result.current.decide({ package: 'stock', ...ACCEPT }))
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    expect(owner.result.current).toMatchObject({ gate: 'terms', isPending: true })
    expect(owner.onDecided).not.toHaveBeenCalled()
    await owner.until(
        ({ gate }) => expect(gate).toBe('open'),
        async () => release()
    )
})

test('two owners accept at the same time, and both succeed', async () => {
    given.terms = [termsOf('tools')]
    const owners = [await openTerms('owner', 'tools'), await openTerms('owner', 'tools')]
    for (const { until } of owners) await until(({ gate }) => expect(gate).toBe('terms'))
    act(() => {
        for (const { result } of owners) result.current.decide({ package: 'tools', ...ACCEPT })
    })
    for (const { until, onDecided } of owners) {
        await until(({ gate }) => expect(gate).toBe('open'))
        await vi.waitFor(() => expect(onDecided).toHaveBeenCalledOnce())
    }
    expect(notices).toEqual([])
})

test('a decline keeps the app closed, and an owner can accept after it', async () => {
    given.terms = [termsOf('cogs')]
    const owner = await openTerms('owner', 'cogs')
    const admin = await openTerms('admin', 'cogs')
    const member = await openTerms('member', 'cogs')
    for (const { until } of [owner, admin, member]) {
        await until(({ isReady }) => expect(isReady).toBe(true))
    }
    act(() => owner.result.current.decide({ package: 'cogs', ...DECLINE }))
    for (const { until } of [owner, admin]) {
        await until(({ entries }) => expect(entries).toMatchObject([{ isDeclined: true }]))
    }
    await owner.until(({ gate }) => expect(gate).toBe('terms'))
    await vi.waitFor(() => expect(owner.onDecided).toHaveBeenCalledExactlyOnceWith('declined'))
    // The rules hide a decline from a member, who does not ask for it
    expect(member.result.current.entries).toMatchObject([{ isDeclined: false }])
    expect(member.reads().join()).not.toContain('declined')
    expect(admin.reads().join()).toContain('declined')

    act(() => owner.result.current.decide({ package: 'cogs', ...ACCEPT }))
    await admin.until(({ entries }) =>
        expect(entries).toMatchObject([{ state: 'accepted', isDeclined: false }])
    )
    // The page of the admin can know it before the owner has the answer
    await vi.waitFor(() => expect(owner.onDecided).toHaveBeenCalledTimes(2))
    // Now a decline has no effect, and the owner must know it
    act(() => owner.result.current.decide({ package: 'cogs', ...DECLINE }))
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].body).toBe('The terms of this app are accepted already.')
    expect(owner.onDecided).toHaveBeenCalledTimes(2)
})

test('an app from before an update tells the owner to load it again', async () => {
    given.terms = [termsOf('forge', () => ({ version: '1', body: 'The old text.' }))]
    const owner = await openTerms('owner', 'forge')
    await owner.until(({ gate }) => expect(gate).toBe('terms'))
    act(() => owner.result.current.decide({ package: 'forge', ...ACCEPT, version: '1' }))
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    expect(notices[0].body).toContain('Load the app again')
    expect(notices[0].action?.label).toBe('Load again')
    notices[0].action?.onPress()
    expect(loadAppAgain).toHaveBeenCalledOnce()
    expect(owner.onDecided).not.toHaveBeenCalled()
    await owner.until(({ gate, isPending }) =>
        expect({ gate, isPending }).toEqual({ gate: 'terms', isPending: false })
    )
})

test('a decision does not lead on a user who left', async () => {
    given.terms = [termsOf('yard')]
    const owner = await openTerms('owner', 'yard')
    await owner.until(({ isReady }) => expect(isReady).toBe(true))
    const { held, release } = hold()
    owner.write.mockRestore()
    const original = owner.db.connection.write.bind(owner.db.connection)
    const write = vi
        .spyOn(owner.db.connection, 'write')
        .mockImplementation((...args) => held.then(() => original(...args)))
    act(() => owner.result.current.decide({ package: 'yard', ...DECLINE }))
    await vi.waitFor(() => expect(write).toHaveBeenCalledOnce())
    owner.unmount()
    release()
    await write.mock.results[0].value
    // The end of the mutation comes some turns after the answer
    const [mutation] = owner.db.queryClient.getMutationCache().getAll()
    await vi.waitFor(() => expect(mutation.state.status).toBe('success'))
    expect(owner.onDecided).not.toHaveBeenCalled()
})

test('with no terms, no read of the decisions goes out and nothing waits', async () => {
    const owner = await openTerms('owner', 'depot')
    expect(owner.result.current).toMatchObject({ entries: [], isReady: true })
    await owner.until(({ gate }) => expect(gate).toBe('open'))
    expect(owner.reads()).toEqual([])
    // Also in the first render
    expect(new Set(owner.prompts.map(prompt => JSON.stringify(prompt)))).toEqual(
        new Set([JSON.stringify({ isReady: true, href: null })])
    )
})

describe('after the app knew the acceptance one time', () => {
    test('its page stays when the state is lost, until the owner hides it', async () => {
        given.terms = [termsOf('vault')]
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        onTestFinished(() => logged.mockRestore())
        const owner = await openTerms('owner', 'vault')
        await owner.until(({ gate }) => expect(gate).toBe('terms'))
        act(() => owner.result.current.decide({ package: 'vault', ...ACCEPT }))
        await owner.until(({ gate }) => expect(gate).toBe('open'))

        owner.gates.length = 0
        act(() => loseDecisions(owner.db))
        await owner.until(({ isReady }) => expect(isReady).toBe(false))
        await owner.until(
            ({ isReady }) => expect(isReady).toBe(true),
            () => act(() => owner.result.current.retry())
        )
        expect(new Set(owner.gates)).toEqual(new Set(['open']))
        expect(owner.result.current.open).toContain('vault')

        act(() => loseDecisions(owner.db))
        await owner.until(({ isReady }) => expect(isReady).toBe(false))
        act(() => owner.result.current.setHidden('vault', true))
        await owner.until(({ gate }) => expect(gate).toBe('hidden'))
        act(() => owner.result.current.setHidden('vault', false))
        await owner.until(({ gate }) => expect(gate).toBe('open'))
        expect(owner.gates).not.toContain('loading')
    })

    // A native app stays connected with its old build after an update of the server
    test('its page stays when the owner accepts the terms of a newer build', async () => {
        given.terms = [termsOf('cellar')]
        const accepted = vi.fn<(row: Row) => void>()
        const owner = await openTerms('owner', 'cellar', (read, address, query, handlers) => {
            const isOfAcceptances = JSON.stringify(query).includes('accepted')
            const onInsert: typeof handlers.onInsert = (row, ...rest) => {
                handlers.onInsert(row, ...rest)
                accepted(row)
            }
            return read(address, query, isOfAcceptances ? { ...handlers, onInsert } : handlers)
        })
        // The server of the test knows one version, so the row of the next one comes from here
        const all: Parameters<Subscribe>[2][] = []
        await owner.until(({ gate }) => expect(gate).toBe('terms'))
        for (const [address, query, handlers] of owner.subscribe.mock.calls) {
            const isRead = address === 'core/terms_decisions'
            if (isRead && JSON.stringify(query).includes('accepted')) all.push(handlers)
        }
        act(() => owner.result.current.decide({ package: 'cellar', ...ACCEPT }))
        await owner.until(({ gate, entries }) =>
            expect([gate, entries[0]?.state]).toEqual(['open', 'accepted'])
        )
        await vi.waitFor(() => expect(accepted).toHaveBeenCalled())

        owner.gates.length = 0
        owner.states.length = 0
        const [first] = accepted.mock.calls[0]
        const next = {
            ...first,
            id: newId(),
            terms_version: '3',
            decided_at: Number(first.decided_at) + 1,
        }
        act(() => {
            for (const handlers of all) handlers.onInsert(next)
        })
        const rows = owner.db.context.collection({
            package: 'core',
            collection: schema.terms_decisions,
        })
        await vi.waitFor(() => expect(rows.has(next.id)).toBe(true))
        await vi.waitFor(() => expect(owner.gates.length).toBeGreaterThan(0))
        expect(new Set(owner.gates)).toEqual(new Set(['open']))
        // An `Agree` would only give `not_current`
        expect(new Set(owner.states)).toEqual(new Set(['accepted']))
        expect(owner.result.current.prompt.href).toBeNull()
    })

    test('another user starts with no knowledge', async () => {
        given.terms = [termsOf('attic')]
        const owner = await openTerms('owner', 'attic')
        await owner.until(({ gate }) => expect(gate).toBe('terms'))
        act(() => owner.result.current.decide({ package: 'attic', ...ACCEPT }))
        await owner.until(({ gate }) => expect(gate).toBe('open'))

        const member = await openTerms('member', 'attic', () => () => {})
        await member.until(({ gate, open }) =>
            expect({ gate, open }).toEqual({
                gate: 'loading',
                open: NAMES.filter(name => name !== 'attic'),
            })
        )
        expect(member.wasOpen()).toBe(false)
    })
})

describe('"Try again"', () => {
    test('reads the decisions again after a failure', async () => {
        given.terms = [termsOf('depot')]
        const { read, mend } = brokenReads()
        const member = await openTerms('member', 'depot', read)
        await member.until(({ facts, isError }) =>
            expect([[...facts.failed], isError]).toEqual([['depot'], true])
        )
        mend()
        // The gate asks, and the list gets the answer too
        await member.until(
            ({ gate, isReady, isError }) =>
                expect({ gate, isReady, isError }).toEqual({
                    gate: 'terms',
                    isReady: true,
                    isError: false,
                }),
            () => act(retryMissingTerms)
        )
        expect(member.wasOpen()).toBe(false)
    })

    test('loads a text again that failed', async () => {
        const { queries } = publicQueryClient.getDefaultOptions()
        publicQueryClient.setDefaultOptions({ queries: { ...queries, retry: false } })
        onTestFinished(() => publicQueryClient.setDefaultOptions({ queries }))
        let isThere = false
        given.terms = [
            termsOf('depot', () => {
                if (isThere) return { version: '2', body: 'You agree.' }
                throw new TypeError('Failed to fetch dynamically imported module: /terms.js')
            }),
        ]
        const member = await openTerms('member', 'depot')
        await member.until(({ facts, isError, areAppsKnown }) =>
            expect([[...facts.failed], isError, areAppsKnown]).toEqual([['depot'], true, true])
        )
        isThere = true
        await member.until(
            ({ gate, entries }) => expect([gate, entries.length]).toEqual(['terms', 1]),
            () => act(retryMissingTerms)
        )
        expect(member.wasOpen()).toBe(false)
    })

    test('loads a text again that does not come', async () => {
        const load = vi
            .fn(() => hold().held as unknown)
            .mockImplementationOnce(() => hold().held)
            .mockImplementation(() => ({ version: '2', body: 'You agree.' }))
        given.terms = [termsOf('depot', load)]
        const member = await openTerms('member', 'depot')
        await member.until(isOnlyDepotUnknown)
        expect(load).toHaveBeenCalledOnce()
        await member.until(
            ({ gate }) => expect(gate).toBe('terms'),
            () => act(retryMissingTerms)
        )
        expect(load).toHaveBeenCalledTimes(2)
    })
})

describe('the start page', () => {
    const LIST = { isReady: true, href: '/a/settings/package-terms' }
    const NOTHING = { isReady: true, href: null }

    test('leads the owner to terms that nobody decided on, one time', async () => {
        given.terms = [termsOf('depot')]
        const owner = await openTerms('owner', 'depot')
        await owner.until(({ prompt }) => expect(prompt).toEqual(LIST))
        // With no answer before, the user would go to another page first
        expect(owner.prompts).not.toContainEqual(NOTHING)
        act(() => usePackageTermsPromptStore.getState().markPrompted())
        expect(owner.result.current.prompt).toEqual(NOTHING)
    })

    test.each(['admin', 'member'] as const)('does not lead an %s there', async role => {
        given.terms = [termsOf('depot')]
        const user = await openTerms(role, 'depot')
        await user.until(({ prompt, isReady }) =>
            expect([prompt, isReady]).toEqual([NOTHING, true])
        )
        expect(user.prompts.map(({ href }) => href)).not.toContain(LIST.href)
    })

    test('does not ask again about declined terms', async () => {
        // The test above declined them
        given.terms = [termsOf('yard')]
        const owner = await openTerms('owner', 'yard')
        await owner.until(({ prompt }) => expect(prompt).toEqual(NOTHING))
        expect(owner.prompts.map(({ href }) => href)).not.toContain(LIST.href)
        expect(owner.result.current.entries).toMatchObject([{ isDeclined: true }])
    })

    test('does not wait for a read that failed', async () => {
        given.terms = [termsOf('depot')]
        const owner = await openTerms('owner', 'depot', brokenReads().read)
        await owner.until(({ prompt }) => expect(prompt).toEqual(NOTHING))
    })
})

describe('terms that the app cannot read', () => {
    test.each([
        ['no version', () => ({ body: 'You agree.' })],
        ['an empty version', () => ({ version: '', body: 'You agree.' })],
        ['no text', () => ({ version: '2', body: ' ' })],
        ['no value', () => undefined],
        [
            'an error',
            () => {
                throw new Error('the module is broken')
            },
        ],
    ])('with %s keep the app closed and give one line in the log', async (_, load) => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        onTestFinished(() => logged.mockRestore())
        given.terms = [termsOf('depot', load)]
        const member = await openTerms('member', 'depot')
        await member.until(({ gate, isReady }) =>
            expect({ gate, isReady }).toEqual({ gate: 'terms', isReady: true })
        )
        // There is nothing that the owner could accept
        expect(member.result.current.entries).toEqual([])
        expect(member.result.current.unreadable).toEqual([{ package: 'depot', name: 'DEPOT' }])
        expect(member.result.current.areAppsKnown).toBe(true)
        await openTerms('member', 'depot')
        expect(logged).toHaveBeenCalledOnce()
        expect(logged.mock.calls[0]).toEqual([
            'core.terms',
            expect.any(Error),
            { package: 'depot' },
        ])
    })

    test('because the package gives two texts keep the app closed and give one line in the log', async () => {
        const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
        onTestFinished(() => logged.mockRestore())
        given.terms = [termsOf('depot'), termsOf('depot')]
        const member = await openTerms('member', 'depot')
        await member.until(({ gate, isReady }) =>
            expect({ gate, isReady }).toEqual({ gate: 'terms', isReady: true })
        )
        expect(member.result.current.entries).toEqual([])
        expect(logged.mock.calls).toEqual([
            [
                'core.terms',
                new Error('A package gives more than one entry of terms'),
                { package: 'depot' },
            ],
        ])
    })

    test('because the file did not come are read again', async () => {
        const load = vi
            .fn(() => ({ version: '2', body: 'You agree.' }))
            .mockImplementationOnce(() => {
                throw new TypeError('Failed to fetch dynamically imported module: /terms.js')
            })
        given.terms = [termsOf('depot', load)]
        const member = await openTerms('member', 'depot')
        await member.until(({ gate }) => expect(gate).toBe('terms'))
        expect(load).toHaveBeenCalledTimes(2)
        expect(member.result.current.entries).toMatchObject([{ package: 'depot', version: '2' }])
    })
})
