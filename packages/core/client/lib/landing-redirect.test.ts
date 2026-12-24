// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { isLandingStep, landingPathOf } from '@tinycld/core/client/internal/lib/landing-step'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import type { Href } from 'one'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type OnState = (state: { routes: { name: string }[] }) => void

const h = vi.hoisted(() => ({
    /** The path that the router has, also when its page is not on the screen yet. */
    pathname: '/gizmos',
    replace: vi.fn(),
    // No promise: the app is native
    load: vi.fn<(href: string) => Promise<null> | undefined>(),
    /** The addresses whose file is there. */
    loaded: {} as Record<string, null>,
    listeners: new Set<OnState>(),
}))

vi.mock('one', () => ({
    Link: {
        resolveHref: (href: string | { pathname: string; params: { id: string } }) =>
            typeof href === 'string' ? href : href.pathname.replace('[id]', href.params.id),
    },
    router: {
        replace: h.replace,
        subscribe: (listener: OnState) => {
            h.listeners.add(listener)
            return () => h.listeners.delete(listener)
        },
    },
    routerStore: {
        preloadRoute: h.load,
        preloadedLoaderData: h.loaded,
        normalizeLoaderPath: (href: string) => href,
    },
    useActiveParams: () => ({}),
    useNavigationContainerRef: () => ({
        addListener: () => () => {},
        isReady: () => true,
        getRootState: () => ({ routes: [{ name: h.pathname }] }),
    }),
    usePathname: () => h.pathname,
    useUnstableGlobalHref: () => h.pathname,
}))

const openDocument = vi.fn()

function tell(path: string) {
    h.pathname = path
    for (const listener of h.listeners) listener({ routes: [{ name: path }] })
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('location', { replace: openDocument })
    h.pathname = '/gizmos'
    for (const address of Object.keys(h.loaded)) delete h.loaded[address]
    for (const mock of [h.replace, openDocument]) mock.mockClear()
    h.load.mockReset()
})
afterEach(() => {
    cleanup()
    // Nothing goes on after the landing page went away
    expect(vi.getTimerCount()).toBe(0)
    // A user on another page ends the note of each move
    tell('/elsewhere')
    expect(h.listeners.size).toBe(0)
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

const HOME = '/gizmos/home' as Href
const LONG = 60_000

const land = (first: Href | null) =>
    renderHook(({ target }) => useLandingRedirect('/gizmos', target), {
        initialProps: { target: first },
    })

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

/** The answer of the next load comes only when the test calls `arrive` or `fail`. One gives null for both. */
function holdFile() {
    const { promise, resolve } = Promise.withResolvers<null>()
    let asked = ''
    h.load.mockImplementationOnce(href => {
        asked = href
        return promise
    })
    const fail = () => act(async () => resolve(null))
    const arrive = () => {
        h.loaded[asked] = null
        return fail()
    }
    return { arrive, fail }
}

it('sends nothing while the target is not known', () => {
    const { rerender } = land(null)
    rerender({ target: null })
    expect(h.replace).not.toHaveBeenCalled()
})

it('sends a target that comes late, one time', () => {
    const { rerender } = land(null)
    rerender({ target: HOME })
    rerender({ target: HOME })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('does not move a user who went to another page before the target came', () => {
    const { rerender } = land(null)
    h.pathname = '/a/settings'
    rerender({ target: HOME })
    expect(h.replace).not.toHaveBeenCalled()
})

it('does not send an equal object again on a new render', () => {
    const target = () => ({ pathname: '/gizmos/[id]', params: { id: 'g1' } }) as unknown as Href
    const { rerender } = land(target())
    rerender({ target: target() })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith(target())
    expect(h.load).toHaveBeenCalledExactlyOnceWith('/gizmos/g1')
})

it('sends again when the user comes back to the landing page', () => {
    h.pathname = '/a/settings'
    const { rerender } = land(HOME)
    expect(h.replace).not.toHaveBeenCalled()
    h.pathname = '/gizmos'
    rerender({ target: HOME })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('moves only when the file of the page is there', async () => {
    const { arrive } = holdFile()
    land(HOME)
    expect(h.replace).not.toHaveBeenCalled()
    await arrive()
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('does not move a user who went to another page before the file came', async () => {
    const { arrive } = holdFile()
    const { rerender } = land(HOME)
    h.pathname = '/a/settings'
    rerender({ target: HOME })
    await arrive()
    expect(h.replace).not.toHaveBeenCalled()
})

it('does not move a user whose next page is not on the screen yet', async () => {
    const { arrive } = holdFile()
    const { rerender } = land(HOME)
    h.pathname = '/widgets'
    await arrive()
    await pass(LONG)
    expect(h.replace).not.toHaveBeenCalled()
    rerender({ target: HOME })
    await pass(LONG)
    expect(h.replace).not.toHaveBeenCalled()
})

// The other page was not on the screen, so no render tells the hook about the Back
it('moves a user who pressed Back before the slow page came', async () => {
    const { arrive } = holdFile()
    land(HOME)
    h.pathname = '/widgets'
    for (const listener of h.listeners) listener({ routes: [{ name: 'widgets' }] })
    h.pathname = '/gizmos'
    await arrive()
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('moves a user who pressed Back after the file came', async () => {
    const { arrive } = holdFile()
    land(HOME)
    h.pathname = '/widgets'
    await arrive()
    expect(h.replace).not.toHaveBeenCalled()
    h.pathname = '/gizmos'
    await pass(LONG)
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('does not move the user after the landing page went away', async () => {
    const { arrive } = holdFile()
    land(HOME).unmount()
    await arrive()
    expect(h.replace).not.toHaveBeenCalled()
})

it('loads the file again after a failure, and then moves the user', async () => {
    const first = holdFile()
    const second = holdFile()
    land(HOME)
    await first.fail()
    expect(h.load).toHaveBeenCalledTimes(1)
    expect(h.replace).not.toHaveBeenCalled()
    await pass(LONG)
    expect(h.load).toHaveBeenCalledTimes(2)
    expect(h.replace).not.toHaveBeenCalled()
    await second.arrive()
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    expect(openDocument).not.toHaveBeenCalled()
})

it('does not move a user who went to another page while the file loads again', async () => {
    const first = holdFile()
    const second = holdFile()
    const { rerender } = land(HOME)
    await first.fail()
    await pass(LONG)
    h.pathname = '/a/settings'
    rerender({ target: HOME })
    await second.arrive()
    await pass(LONG)
    expect(h.replace).not.toHaveBeenCalled()
})

it('opens the page as a document when its file never comes', async () => {
    h.load.mockImplementation(async () => null)
    land(HOME)
    await pass(LONG)
    expect(openDocument).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    expect(h.replace).not.toHaveBeenCalled()
})

it('opens no document for a user who went to another page', async () => {
    h.load.mockImplementation(async () => null)
    land(HOME)
    await pass(0)
    h.pathname = '/a/settings'
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
    expect(h.replace).not.toHaveBeenCalled()
})

it('says that the move is of the app, only from the move until the next visit', async () => {
    const { arrive } = holdFile()
    const { rerender } = land('/gizmos/my%20home?tab=all' as Href)
    const isStep = () => isLandingStep('/gizmos', '/gizmos/my home')
    expect(isStep()).toBe(false)
    await arrive()
    expect(isStep()).toBe(true)

    h.pathname = '/gizmos/my home'
    rerender({ target: null })
    expect(isStep()).toBe(true)
    h.pathname = '/gizmos'
    rerender({ target: null })
    expect(isStep()).toBe(false)
})

it('knows the end of its move while the router has only a part of the path', () => {
    land('/widgets/one/home' as Href)
    // The router tells the new state before it has it
    tell('/gizmos')
    tell('/widgets')
    expect(landingPathOf('/widgets')).toBe('/widgets/one/home')
    expect(landingPathOf('/cogs')).toBe('/cogs')
    tell('/widgets/one/home')
    expect(landingPathOf('/widgets')).toBe('/widgets')
    expect(h.listeners.size).toBe(0)
})

it('ends the note of its move when the user goes to another page', () => {
    land('/widgets/one/home' as Href)
    tell('/widgets')
    tell('/cogs')
    expect(landingPathOf('/widgets')).toBe('/widgets')
    expect(h.listeners.size).toBe(0)
})

it('does not change a move that is on its way when a new target comes', () => {
    const { rerender } = land(HOME)
    rerender({ target: '/gizmos/other' as Href })
    rerender({ target: null })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    expect(isLandingStep('/gizmos', '/gizmos/home')).toBe(true)
})
