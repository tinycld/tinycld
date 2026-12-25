// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError } from '@ferrobase/client'
import { act, cleanup } from '@testing-library/react'
import {
    useClosedPackages,
    useOpenPackages,
    usePackageGate,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { useHiddenApps } from '@tinycld/core/client/internal/lib/use-hidden-apps'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    expect,
    onTestFinished,
    test,
    vi,
} from 'vitest'

vi.mock('ferrobase:packages', () => {
    const entry = (name: string) => ({
        name,
        version: '1.0.0',
        mount: `/${name}`,
        nav: { label: name, icon: 'box', order: 1 },
        settings: [],
        help: [],
    })
    return {
        packages: [{ ...entry('core'), mount: null, nav: null }, entry('shop'), entry('stock')],
        slot: () => [],
    }
})

let server: TestServer

beforeAll(async () => {
    server = await startCoreServer()
})
afterAll(() => server?.stop())

let notices: ErrorNotice[]
let stopNotices: () => void

beforeEach(() => {
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
})
afterEach(() => {
    cleanup()
    stopNotices()
})

const nameOf = (name: string) => name
const NAMES = ['shop', 'stock']

async function openApps(role: 'owner' | 'member') {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const write = vi.spyOn(db.connection, 'write')
    const view = renderLiveHook(
        () => ({
            ...useHiddenApps(),
            open: useOpenPackages(NAMES, nameOf),
            closed: useClosedPackages(),
            gate: usePackageGate('shop'),
        }),
        { db }
    )
    // Before the answer, no app shows and none is called turned off
    expect(view.result.current).toMatchObject({ isReady: false, open: [], gate: 'loading' })
    expect([...view.result.current.closed]).toEqual(NAMES)
    // The gate also waits for the access of the user, a read of its own that can end later
    await view.until(({ isReady, gate }) => {
        expect(isReady).toBe(true)
        expect(gate).not.toBe('loading')
    })
    const operations = () => write.mock.calls.map(([ops]) => ops.map(({ op }) => op).join())
    /** Waits for the answer to each write. */
    const settled = async () => {
        // A mutation sends its write some microtasks after the call, so at first there is nothing to wait for
        await act(() => new Promise(done => setTimeout(done)))
        await act(() => Promise.allSettled(write.mock.results.map(({ value }) => value)))
    }
    return { ...view, operations, settled }
}

test('an owner hides an app for each user, and shows it again', async () => {
    const owner = await openApps('owner')
    const member = await openApps('member')
    expect(member.result.current.open).toEqual(NAMES)

    act(() => owner.result.current.setHidden('shop', true))
    await member.until(({ gate }) => expect(gate).toBe('hidden'))
    expect(member.result.current.open).toEqual(['stock'])
    expect([...member.result.current.closed]).toEqual(['shop'])
    expect(owner.result.current.open).toEqual(['stock'])

    act(() => owner.result.current.setHidden('shop', false))
    await member.until(({ gate }) => expect(gate).toBe('open'))
    expect(member.result.current.open).toEqual(NAMES)
    expect(owner.operations()).toEqual(['insert', 'delete'])
})

test('two owners hide the same app, and then show it, with no error', async () => {
    const [first, second] = [await openApps('owner'), await openApps('owner')]
    for (const isHidden of [true, false]) {
        act(() => {
            first.result.current.setHidden('shop', isHidden)
            second.result.current.setHidden('shop', isHidden)
        })
        for (const { until, settled } of [first, second]) {
            await until(({ gate }) => expect(gate).toBe(isHidden ? 'hidden' : 'open'))
            await settled()
        }
        // The refused row goes, and the one of the other owner is there
        for (const { until } of [first, second]) {
            await until(({ gate }) => expect(gate).toBe(isHidden ? 'hidden' : 'open'))
        }
    }
    for (const { operations } of [first, second]) {
        expect(operations()).toEqual(['insert', 'delete'])
    }
    expect(notices).toEqual([])
})

test('fast changes end with the last one', async () => {
    const owner = await openApps('owner')
    const member = await openApps('member')
    act(() => owner.result.current.setHidden('stock', true))
    await owner.until(({ hidden }) => expect([...hidden]).toEqual(['stock']))
    act(() => owner.result.current.setHidden('stock', false))
    await owner.until(({ hidden }) => expect([...hidden]).toEqual([]))
    act(() => owner.result.current.setHidden('stock', true))
    await member.until(({ hidden }) => expect([...hidden]).toEqual(['stock']))
    act(() => owner.result.current.setHidden('stock', false))
    await member.until(({ hidden }) => expect([...hidden]).toEqual([]))
    expect(notices).toEqual([])
})

test('one "Try again" is for each part of the app that reads the hidden apps', async () => {
    const owner = await openApps('owner')
    act(() => owner.result.current.setHidden('shop', true))
    await owner.until(({ gate }) => expect(gate).toBe('hidden'))
    await owner.settled()

    const { id, token } = await server.signIn({ role: 'member' })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    const read = db.connection.subscribe.bind(db.connection)
    let isBroken = true
    vi.spyOn(db.connection, 'subscribe').mockImplementation((...args) => {
        const [address, , { onError }] = args
        if (address !== 'core/hidden_apps' || !isBroken) return read(...args)
        queueMicrotask(() => onError?.(new FerrobaseError('invalid_query', 'No')))
        return () => {}
    })
    // Each of the two hooks has a read of its own
    const { until, result } = renderLiveHook(
        () => ({ screen: useHiddenApps(), rail: useOpenPackages(NAMES, nameOf) }),
        { db }
    )
    await until(({ screen, rail }) => expect([screen.isError, rail]).toEqual([true, NAMES]))
    isBroken = false
    await until(
        ({ screen, rail }) => expect([[...screen.hidden], rail]).toEqual([['shop'], ['stock']]),
        () => act(() => result.current.screen.retry())
    )

    act(() => owner.result.current.setHidden('shop', false))
    await owner.until(({ gate }) => expect(gate).toBe('open'))
    await owner.settled()
})

test('a refusal takes the change back and tells the user', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    onTestFinished(() => {
        logged.mockRestore()
        warned.mockRestore()
    })
    const member = await openApps('member')
    act(() => member.result.current.setHidden('shop', true))
    await member.settled()
    await vi.waitFor(() => expect(notices).toHaveLength(1))
    await member.until(({ gate }) => expect(gate).toBe('open'))
})
