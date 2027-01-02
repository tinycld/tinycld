// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { newId } from '@ferrobase/client'
import { cleanup, renderHook } from '@testing-library/react'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import { useIsPackageOpen } from '@tinycld/core/client/lib/use-is-package-open'
import {
    type Client,
    insert,
    remove,
    testClients,
} from '@tinycld/core/server/internal/schema-client'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from 'vitest'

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
        packages: [{ ...entry('core'), mount: null, nav: null }, entry('shop'), entry('cart')],
        slot: (name: string) => (name === 'core.guestShares' ? [{ package: 'cart' }] : []),
    }
})

let server: TestServer
let clients: ReturnType<typeof testClients>
let manager: Client

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    manager = await clients.signIn('owner')
})
afterEach(cleanup)
afterAll(async () => {
    clients?.close()
    await server?.stop()
})

async function signIn(role: 'owner' | 'admin' | 'member' | 'guest') {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    return { id, db }
}

const useAnswers = () => ({
    shop: useIsPackageOpen('shop'),
    cart: useIsPackageOpen('cart'),
    absent: useIsPackageOpen('absent'),
})

const UNKNOWN = { shop: undefined, cart: undefined, absent: false }
const OPEN = { shop: true, cart: true, absent: false }
// A guest with no row has only what people shared, and only `cart` takes shares
const SHARED = { shop: false, cart: true, absent: false }

it.each([
    ['owner', OPEN],
    ['admin', OPEN],
    ['member', OPEN],
    ['guest', SHARED],
] as const)('is not known at first, and then what the navigation of a %s has', async (role, end) => {
    const { db } = await signIn(role)
    const { result, until } = renderLiveHook(useAnswers, { db })
    expect(result.current).toEqual(UNKNOWN)
    await until(value => expect(value).toEqual(end))
})

it('is false for a person with the level `none`', async () => {
    const { id, db } = await signIn('member')
    const { until } = renderLiveHook(useAnswers, { db })
    await until(value => expect(value).toEqual(OPEN))
    const row = { id: newId(), user: id, pkg: 'shop', access: 'none' }
    await insert(manager, 'core/org_pkg_access', row)
    await until(value => expect(value).toEqual({ ...OPEN, shop: false }))
    await remove(manager, 'core/org_pkg_access', row.id)
    await until(value => expect(value).toEqual(OPEN))
})

it('is false for an app that an owner turned off, also for the owner', async () => {
    const { db } = await signIn('owner')
    const { until } = renderLiveHook(useAnswers, { db })
    await until(value => expect(value).toEqual(OPEN))
    const row = { id: newId(), package: 'shop' }
    await insert(manager, 'core/hidden_apps', row)
    await until(value => expect(value).toEqual({ ...OPEN, shop: false }))
    await remove(manager, 'core/hidden_apps', row.id)
    await until(value => expect(value).toEqual(OPEN))
})

it('reads each collection one time for all callers', async () => {
    const { db } = await signIn('member')
    const subscribe = vi.spyOn(db.connection, 'subscribe')
    const useMany = () => [useAnswers(), useAnswers(), useAnswers()]
    const { until } = renderLiveHook(useMany, { db })
    await until(value => expect(value).toEqual([OPEN, OPEN, OPEN]))
    const addresses = subscribe.mock.calls.map(([address]) => address).sort()
    expect(addresses).toEqual(['core/hidden_apps', 'core/org_pkg_access', 'users'])
})

it('is true for an installed package with nobody signed in, and does not throw', () => {
    const { result } = renderHook(useAnswers)
    expect(result.current).toEqual(OPEN)
})
