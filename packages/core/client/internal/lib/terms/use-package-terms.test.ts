// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { startServer, type TestServer } from '@ferrobase/client/testing'
import { act, cleanup } from '@testing-library/react'
import {
    useAreAppsKnown,
    useOpenPackages,
    usePackageGate,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { publicQueryClient } from '@tinycld/core/client/internal/lib/public-query-client'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import {
    usePackageTermsList,
    useTermsDecision,
} from '@tinycld/core/client/internal/lib/terms/use-package-terms'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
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

const NAMES = vi.hoisted(() => ['shop', 'stock', 'tools', 'cogs', 'forge', 'depot'])
const given = vi.hoisted(() => ({ terms: [] as { package: string; load: () => unknown }[] }))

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

async function openTerms(role: 'owner' | 'admin' | 'member', name: string) {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const subscribe = vi.spyOn(db.connection, 'subscribe')
    const write = vi.spyOn(db.connection, 'write')
    const onDecided = vi.fn()
    const view = renderLiveHook(
        () => ({
            ...usePackageTermsList(),
            ...useTermsDecision({ onDecided }),
            gate: usePackageGate(name),
            open: useOpenPackages(NAMES, nameOf),
            areAppsKnown: useAreAppsKnown(),
        }),
        { db }
    )
    /** The filters of the reads of the decisions. */
    const reads = () =>
        subscribe.mock.calls
            .filter(([address]) => address === 'core/terms_decisions')
            .map(([, query]) => JSON.stringify(query))
    return { ...view, db, write, onDecided, reads }
}

test('an acceptance of the owner opens the app for each user', async () => {
    given.terms = [termsOf('shop')]
    const member = await openTerms('member', 'shop')
    // Before the state is known: closed, and the apps with no terms wait for nothing of it
    expect(member.result.current.gate).toBe('loading')
    await member.until(({ gate }) => expect(gate).toBe('terms'))
    expect(member.result.current.open).toEqual(NAMES.filter(name => name !== 'shop'))
    const pending = { package: 'shop', name: 'SHOP', version: '2', state: 'pending' }
    await member.until(({ isReady }) => expect(isReady).toBe(true))
    expect(member.result.current.entries).toEqual([{ ...pending, isDeclined: false }])

    const owner = await openTerms('owner', 'shop')
    await owner.until(({ gate }) => expect(gate).toBe('terms'))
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
    let release = () => {}
    const held = new Promise<void>(resolve => {
        release = resolve
    })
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
    expect(owner.result.current.gate).toBe('terms')
    await vi.waitFor(() => expect(owner.onDecided).toHaveBeenCalledOnce())
    // The rules hide a decline from a member, who does not ask for it
    expect(member.result.current.entries).toMatchObject([{ isDeclined: false }])
    expect(member.reads().join()).not.toContain('declined')
    expect(admin.reads().join()).toContain('declined')

    act(() => owner.result.current.decide({ package: 'cogs', ...ACCEPT }))
    await admin.until(({ entries }) =>
        expect(entries).toMatchObject([{ state: 'accepted', isDeclined: false }])
    )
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
    expect(owner.onDecided).not.toHaveBeenCalled()
    expect(owner.result.current.gate).toBe('terms')
})

test('with no terms, no read of the decisions goes out and nothing waits', async () => {
    const owner = await openTerms('owner', 'depot')
    expect(owner.result.current).toMatchObject({ entries: [], isReady: true })
    await owner.until(({ gate }) => expect(gate).toBe('open'))
    expect(owner.reads()).toEqual([])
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
        expect(member.result.current.areAppsKnown).toBe(true)
        await openTerms('member', 'depot')
        expect(logged).toHaveBeenCalledOnce()
        expect(logged.mock.calls[0]).toEqual([
            'core.terms',
            expect.any(Error),
            { package: 'depot' },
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
