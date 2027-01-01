// @vitest-environment happy-dom
// The order of two moves at a sign-out: a page that the app opens on purpose, and then the gate that takes the query of
// the signed-in page away. The last move wins, so the second one must not take the place of the first.
import { act, cleanup, render } from '@testing-library/react'
import { goBack } from '@tinycld/core/client/internal/lib/page-moves'
import { usePathOnlyAtSignOut } from '@tinycld/core/client/internal/lib/use-path-only-at-sign-out'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { CONNECT_HREF } from '@tinycld/core/client/lib/org-routes'
import type { Href } from 'one'
import { createElement } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const one = vi.hoisted(() => ({
    loaded: {} as Record<string, null>,
    preload: vi.fn<(address: string) => Promise<null>>(),
    router: { push: vi.fn(), navigate: vi.fn(), replace: vi.fn(), back: vi.fn() },
}))
vi.mock('one', () => ({
    Link: { resolveHref: (href: string) => href },
    router: one.router,
    routerStore: {
        routeInfo: { unstable_globalHref: '/a/account/servers' },
        normalizeLoaderPath: (address: string) => address,
        preloadedLoaderData: one.loaded,
        preloadingLoader: {},
        preloadRoute: one.preload,
    },
}))

const OLD = '/a/account/servers?q=private+words#part'
const files = new Map<string, () => Promise<void>>()

function Gate({ screen }: { screen: string | null }) {
    usePathOnlyAtSignOut({ current: null } as never, screen)
    return null
}

/** The signed-in page shows, then the press, then the sign-in form in its place. */
function signOutAfter(press: () => void) {
    const gate = render(createElement(Gate, { screen: null }))
    act(press)
    gate.rerender(createElement(Gate, { screen: 'signIn' }))
}

const moves = () => one.router.replace.mock.calls.map(call => call[0])
const pushes = () => one.router.push.mock.calls.map(call => call[0])

beforeEach(() => {
    history.replaceState(null, '', OLD)
    one.router.replace.mockImplementation(() => new Promise<void>(() => {}))
    one.preload.mockImplementation(address => {
        const { promise, resolve } = Promise.withResolvers<null>()
        files.set(address, async () => {
            one.loaded[address] = null
            resolve(null)
            await promise
            await Promise.resolve()
        })
        return promise
    })
})
afterEach(() => {
    cleanup()
    goBack()
    for (const address of Object.keys(one.loaded)) delete one.loaded[address]
    files.clear()
    vi.clearAllMocks()
})

const disconnect = () => openPage(CONNECT_HREF, { action: 'replace' })

it('keeps a public page that the app opens, whose files are on their way', async () => {
    one.loaded['/a/account/servers'] = null
    signOutAfter(disconnect)
    await act(async () => files.get('/a/connect')?.())
    expect(moves()).toEqual(['/a/connect'])
})

it('keeps a public page that One opens at that time', () => {
    one.loaded['/a/connect'] = null
    one.loaded['/a/account/servers'] = null
    signOutAfter(disconnect)
    expect(moves()).toEqual(['/a/connect'])
})

it('takes the query away when no page is on its way', () => {
    one.loaded['/a/account/servers'] = null
    signOutAfter(() => {})
    expect(moves()).toEqual(['/a/account/servers'])
})

it('takes the place of a signed-in page that is on its way, which can hold the words', async () => {
    one.loaded['/a/account/servers'] = null
    signOutAfter(() => openPage('/a/mail?q=private' as Href))
    await act(async () => files.get('/a/mail?q=private')?.())
    expect(moves()).toEqual(['/a/account/servers'])
    expect(pushes()).toEqual([])
})
