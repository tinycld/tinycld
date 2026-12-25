// @vitest-environment happy-dom
// With the real source of One for native: a mock cannot tell what One makes of a replace. The package gives Vitest only
// the build for web, so the source comes by its path.
import { cleanup, renderHook } from '@testing-library/react'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { type Href, router, routerStore } from 'one'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setOS } from '../../../../tests/native-os'

type Initialize = Parameters<typeof routerStore.initialize>
type Files = Record<string, () => Promise<object>>

// One reads it when it loads
vi.hoisted(() => {
    process.env.TAMAGUI_TARGET = 'native'
})
vi.unmock('@react-navigation/native')
vi.mock('one', async () => {
    const source = <T extends object>(file: string) =>
        vi.importActual<T>(`../../../../node_modules/one/src/${file}`)
    return {
        ...(await source('hooks')),
        ...(await source('router/imperative-api')),
        Link: await source('link/href'),
        routerStore: await source('router/router'),
    }
})

const navigation = {
    state: {},
    dispatch: vi.fn(),
    resetRoot: vi.fn(),
}

/** Starts One with these pages. The user came from the page of `widgets` to the start page of `gizmos`. */
async function openStart(files: Files) {
    const { globbedRoutesToRouteContext } = await vi.importActual<{
        globbedRoutesToRouteContext: (files: Files, root: string) => Initialize[0]
    }>('../../../../node_modules/one/src/router/useViteRoutes')
    const names = ['widgets/index', 'gizmos/index']
    navigation.state = {
        key: 'root',
        type: 'stack',
        index: 1,
        stale: false,
        routeNames: [...names, 'gizmos/home'],
        routes: names.map(name => ({ key: name, name })),
    }
    const container = {
        ...navigation,
        isReady: () => true,
        getRootState: () => navigation.state,
        getCurrentRoute: () => ({ key: 'gizmos/index', name: 'gizmos/index' }),
        addListener: () => () => {},
        removeListener: () => {},
    }
    routerStore.initialize(
        globbedRoutesToRouteContext(files, 'app'),
        { ...container, current: container } as unknown as Initialize[1],
        new URL('http://one.test/gizmos')
    )
}

const page = async () => ({ default: () => null })
const land = (href: string) => renderHook(() => useLandingRedirect('/gizmos', href as Href))

beforeEach(() => setOS('android'))
afterEach(() => {
    cleanup()
    setOS('web')
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    navigation.dispatch.mockReset()
    navigation.resetRoot.mockReset()
})

// In a development build, One moves before the module is there, and in a release build after it
it.each([
    'development',
    'production',
])('keeps the app that the user came from when the page did not load yet (%s)', async mode => {
    vi.stubEnv('NODE_ENV', mode)
    await openStart({
        '/app/_layout.tsx': page,
        '/app/widgets/index.tsx': page,
        '/app/gizmos/index.tsx': page,
        '/app/gizmos/home.tsx': page,
    })
    land('/gizmos/home')
    await vi.waitFor(() => {
        const { dispatch, resetRoot } = navigation
        expect(dispatch.mock.calls.length + resetRoot.mock.calls.length).toBe(1)
    })
    expect(navigation.resetRoot).not.toHaveBeenCalled()
    expect(navigation.dispatch).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
            type: 'REPLACE',
            target: 'root',
            source: 'gizmos/index',
            payload: expect.objectContaining({ name: 'gizmos/home' }),
        })
    )
})

const TREE = [
    '_layout',
    'index',
    'widgets/index',
    'gizmos/index',
    'gizmos/home',
    '(shop)/_layout',
    '(shop)/orders/index',
    '(shop)/orders/new',
    '(shop)/orders/[id]',
    '(shop)/orders/[id]/lines/[line]',
    '(shop)/orders/[...rest]',
    // A layout with a page of its own name has another name in the state
    'stock/_layout',
    'stock/index',
    'stock/stock',
]

it.each([
    { address: '/', file: 'index' },
    { address: '/gizmos/home?tab=all#top', file: 'gizmos/home' },
    { address: '/orders', file: '(shop)/orders/index' },
    { address: '/orders/new', file: '(shop)/orders/new' },
    { address: '/orders/o%201', file: '(shop)/orders/[id]' },
    { address: '/orders/o1/lines/l1', file: '(shop)/orders/[id]/lines/[line]' },
    { address: '/orders/o1/other/page', file: '(shop)/orders/[...rest]' },
    { address: '/stock', file: 'stock/index' },
    { address: '/stock/stock', file: 'stock/stock' },
])('loads only $file before the move to $address', async ({ address, file }) => {
    const asked: string[] = []
    const never = (name: string) => () => {
        asked.push(name)
        return new Promise<object>(() => {})
    }
    await openStart(Object.fromEntries(TREE.map(name => [`/app/${name}.tsx`, never(name)])))
    const replace = vi.spyOn(router, 'replace').mockImplementation(() => {})
    land(address)
    expect(asked).toEqual([file])
    expect(replace).not.toHaveBeenCalled()
})

it('moves at once to an address that has no page', async () => {
    await openStart({ '/app/_layout.tsx': page, '/app/gizmos/index.tsx': page })
    const replace = vi.spyOn(router, 'replace').mockImplementation(() => {})
    land('/cogs')
    expect(replace).toHaveBeenCalledExactlyOnceWith('/cogs')
})
