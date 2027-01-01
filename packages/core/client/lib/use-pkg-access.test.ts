// @vitest-environment happy-dom
// The page of the test has another origin than the test server:
// @vitest-environment-options {"settings":{"fetch":{"disableSameOriginPolicy":true}}}
import { FerrobaseError, newId } from '@ferrobase/client'
import { act, cleanup, renderHook } from '@testing-library/react'
import {
    useAreAppsKnown,
    useHasPackageSettings,
    useOpenPackages,
    usePackageGate,
} from '@tinycld/core/client/internal/lib/closed-packages'
import { retryMissingAccess, useAccessFacts } from '@tinycld/core/client/internal/lib/pkg-access'
import { renderLiveHook } from '@tinycld/core/client/internal/lib/render-live-hook'
import { type Db, openDb } from '@tinycld/core/client/lib/data'
import {
    usePkgAccess,
    usePkgAccessResult,
    usePkgGrant,
} from '@tinycld/core/client/lib/use-pkg-access'
import {
    type Client,
    insert,
    remove,
    testClients,
    update,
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
        packages: [
            { ...entry('core'), mount: null, nav: null },
            entry('shop'),
            entry('stock'),
            entry('cart'),
        ],
        slot: (name: string) => (name === 'core.guestShares' ? [{ package: 'cart' }] : []),
    }
})

let server: TestServer
let clients: ReturnType<typeof testClients>
let manager: Client

beforeAll(async () => {
    server = await startCoreServer()
    clients = testClients(server)
    manager = await clients.signIn('admin')
})
afterEach(cleanup)
afterAll(async () => {
    clients?.close()
    await server?.stop()
})

const nameOf = (name: string) => name
const NAMES = ['shop', 'stock']

type Role = 'owner' | 'admin' | 'member' | 'guest'

async function signIn(role: Role) {
    const { id, token } = await server.signIn({ role })
    const auth = (() => token) as unknown as Parameters<typeof openDb>[0]['auth']
    const db: Db = openDb({ url: server.url, auth }, id)
    onTestFinished(() => db.close())
    return { id, db }
}

const useShop = () => ({
    ...usePkgAccessResult('shop'),
    other: usePkgAccess('stock'),
    gate: usePackageGate('shop'),
    open: useOpenPackages(NAMES, nameOf),
    state: useAccessFacts().state,
    areKnown: useAreAppsKnown(),
})

const renderShop = (db: Db) => renderLiveHook(useShop, { db })

const LOADING = { access: 'none', isReady: false, gate: 'loading', open: [], state: 'loading' }
const FULL = { access: 'full', isReady: true, gate: 'open', open: NAMES, other: 'full' }
const NOTHING = { access: 'none', isReady: true, gate: 'denied', open: [], other: 'none' }

it.each([
    ['owner', FULL],
    ['admin', FULL],
    ['member', FULL],
    ['guest', NOTHING],
] as const)('gives a %s no app before the level is known, then the level of the role', async (role, end) => {
    const { db } = await signIn(role)
    const { result, until } = renderShop(db)
    expect(result.current).toMatchObject(LOADING)
    await until(value => expect(value).toMatchObject(end))
})

it.each([
    ['member', FULL, 'none'],
    ['member', FULL, 'readonly'],
    ['guest', NOTHING, 'full'],
    ['guest', NOTHING, 'readonly'],
] as const)('follows each change of the row of a %s (%#)', async (role, byRole, level) => {
    const { id, db } = await signIn(role)
    const { until } = renderShop(db)
    await until(value => expect(value).toMatchObject(byRole))

    const row = { id: newId(), user: id, pkg: 'shop', access: level }
    await insert(manager, 'core/org_pkg_access', row)
    const isClosed = level === 'none'
    await until(value =>
        expect(value).toMatchObject({
            access: level,
            gate: isClosed ? 'denied' : 'open',
            // The row is of one package
            other: byRole.other,
        })
    )
    await update(manager, 'core/org_pkg_access', row.id, { access: 'full' })
    await until(value => expect(value).toMatchObject({ access: 'full', gate: 'open' }))
    await remove(manager, 'core/org_pkg_access', row.id)
    await until(value => expect(value).toMatchObject(byRole))
})

const useCart = () => ({
    access: usePkgAccess('cart'),
    grant: usePkgGrant('cart'),
    gate: usePackageGate('cart'),
    open: useOpenPackages(['shop', 'cart'], nameOf),
    hasSettings: useHasPackageSettings()('cart'),
})

// `cart` gives to the slot `core.guestShares`
it('opens a package with shares for a guest with no row, and closes it for the row `none`', async () => {
    const { id, db } = await signIn('guest')
    const { until } = renderLiveHook(useCart, { db })
    await until(value =>
        expect(value).toEqual({
            access: 'none',
            grant: 'shared',
            gate: 'open',
            open: ['cart'],
            hasSettings: false,
        })
    )
    await insert(manager, 'core/org_pkg_access', {
        id: newId(),
        user: id,
        pkg: 'cart',
        access: 'none',
    })
    await until(value =>
        // The gate already closes the screens of the package
        expect(value).toEqual({
            access: 'none',
            grant: 'none',
            gate: 'denied',
            open: [],
            hasSettings: true,
        })
    )
})

it('keeps the full level of an admin with a row', async () => {
    const { id, db } = await signIn('admin')
    await insert(manager, 'core/org_pkg_access', {
        id: newId(),
        user: id,
        pkg: 'shop',
        access: 'none',
    })
    const { until } = renderShop(db)
    await until(value => expect(value).toMatchObject(FULL))
})

it('stays closed after a failed read of the rows, and opens after another try', async () => {
    const { db } = await signIn('member')
    const read = db.connection.subscribe.bind(db.connection)
    let isBroken = true
    vi.spyOn(db.connection, 'subscribe').mockImplementation((...args) => {
        const [address, , { onError }] = args
        if (address !== 'core/org_pkg_access' || !isBroken) return read(...args)
        queueMicrotask(() => onError?.(new FerrobaseError('invalid_query', 'No')))
        return () => {}
    })
    const { until } = renderShop(db)
    await until(value =>
        expect(value).toMatchObject({ ...LOADING, state: 'failed', areKnown: true })
    )
    isBroken = false
    await until(
        value => expect(value).toMatchObject({ ...FULL, state: 'ready' }),
        () => act(() => retryMissingAccess())
    )
})

it('gives no level with no signed-in user, and closes no app', () => {
    const { result } = renderHook(() => ({
        ...usePkgAccessResult('shop'),
        gate: usePackageGate('shop'),
    }))
    expect(result.current).toEqual({ access: 'none', isReady: true, gate: 'open' })
})
