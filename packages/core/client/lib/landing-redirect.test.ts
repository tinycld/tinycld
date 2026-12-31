// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { isLandingStep, landingPathOf } from '@tinycld/core/client/internal/lib/landing-step'
import { goBack } from '@tinycld/core/client/internal/lib/page-moves'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setOS } from '../../../../tests/native-os'

type OnState = (state: { routes: { name: string }[] }) => void

const h = vi.hoisted(() => ({
    /** The path that One has, also when its page is not on the screen yet. */
    pathname: '/gizmos',
    replace: vi.fn(),
    // No promise: the app is native
    load: vi.fn<(href: string) => Promise<null> | undefined>(),
    /** The addresses whose file is there. */
    loaded: {} as Record<string, null>,
    /** On native, One throws a promise while the module of the page is on its way. */
    loadModule: vi.fn<() => object>(),
    listeners: new Set<OnState>(),
    push: vi.fn(),
}))

vi.mock('one', () => ({
    Link: {
        resolveHref: (href: string | { pathname: string; params: { id: string } }) =>
            typeof href === 'string' ? href : href.pathname.replace('[id]', href.params.id),
    },
    router: {
        back: () => {},
        push: h.push,
        replace: h.replace,
        subscribe: (listener: OnState) => {
            h.listeners.add(listener)
            return () => h.listeners.delete(listener)
        },
    },
    routerStore: {
        get routeInfo() {
            return { unstable_globalHref: h.pathname }
        },
        preloadRoute: h.load,
        preloadedLoaderData: h.loaded,
        preloadingLoader: {},
        normalizeLoaderPath: (href: string) => href,
        // `landing-redirect-native.test.ts` has the real tree of pages
        routeNode: { children: [{ route: 'home', children: [], loadRoute: h.loadModule }] },
        snapshot: () => ({
            linking: { getStateFromPath: () => ({ routes: [{ name: 'home' }] }) },
        }),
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

const ANSWERS = async () => Response.json({ product: 'tinycld' })
const IS_DOWN = async () => {
    throw new TypeError('Failed to fetch')
}
/** What a request to the server gives. */
const server = vi.fn<() => Promise<Response>>()

function tell(path: string) {
    h.pathname = path
    for (const listener of h.listeners) listener({ routes: [{ name: path }] })
}

beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('location', { replace: openDocument, origin: 'http://localhost' })
    vi.stubGlobal('fetch', server)
    server.mockImplementation(ANSWERS)
    h.pathname = '/gizmos'
    for (const address of Object.keys(h.loaded)) delete h.loaded[address]
    for (const mock of [h.push, h.replace, openDocument]) mock.mockClear()
    h.load.mockReset()
})
afterEach(() => {
    cleanup()
    // No press of this test is on its way in the next one
    goBack()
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

/** Mounts the landing page, and does nothing more. */
const mount = (first: Href | null) =>
    renderHook(({ target }) => useLandingRedirect('/gizmos', target), {
        initialProps: { target: first },
    })

/** On web, the hook starts its first load in the next task. */
const nextTask = () => act(() => void vi.advanceTimersByTime(0))

/** `mount`, and each render followed by the next task. */
function land(first: Href | null) {
    const hook = mount(first)
    nextTask()
    return {
        ...hook,
        rerender: (props: { target: Href | null }) => {
            hook.rerender(props)
            nextTask()
        },
    }
}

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

it('moves one time when StrictMode runs the effects of the page two times', async () => {
    renderHook(() => useLandingRedirect('/gizmos', HOME), { reactStrictMode: true })
    nextTask()
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    await pass(LONG)
    expect(h.replace).toHaveBeenCalledOnce()
})

// A move in the task of the push to the landing page would take the place of that push in the history of the browser
it('moves in the next task, and not in the task that mounts the page', () => {
    mount(HOME)
    expect(h.replace).not.toHaveBeenCalled()
    nextTask()
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('does not move a user whose landing page went away before the next task', () => {
    mount(HOME).unmount()
    nextTask()
    expect(h.load).not.toHaveBeenCalled()
    expect(h.replace).not.toHaveBeenCalled()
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

/** As in One, the path changes at the move, and the page shows later. */
const moveThePath = () =>
    h.replace.mockImplementationOnce((href: string) => {
        h.pathname = href
    })

it('moves a user who pressed Back after the file came', async () => {
    moveThePath()
    const { arrive } = holdFile()
    land(HOME)
    h.pathname = '/widgets'
    await arrive()
    expect(h.replace).not.toHaveBeenCalled()
    h.pathname = '/gizmos'
    await pass(LONG)
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('sends a user who pressed Back after the move to the target of that time', async () => {
    moveThePath()
    moveThePath()
    const { rerender } = land(HOME)
    // The Back comes before a render with the new path, and never in the task of the move itself
    await pass(0)
    h.pathname = '/gizmos'
    rerender({ target: '/gizmos/other' as Href })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    await pass(LONG)
    expect(h.replace.mock.calls).toEqual([['/gizmos/home'], ['/gizmos/other']])
})

// One answers a move with a load of the document when the app is older than the server
it('does not repeat a move that leaves the path as it is', async () => {
    const { rerender } = land(HOME)
    await pass(LONG)
    rerender({ target: '/gizmos/other' as Href })
    await pass(LONG)
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('sets no timer when the move itself takes the landing page away', async () => {
    const { arrive } = holdFile()
    const { unmount } = land(HOME)
    h.replace.mockImplementationOnce(() => unmount())
    await arrive()
    expect(h.replace).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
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

it('keeps trying and opens no document while the server does not answer', async () => {
    h.load.mockImplementation(async () => null)
    server.mockImplementation(IS_DOWN)
    moveThePath()
    land(HOME)
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
    expect(h.replace).not.toHaveBeenCalled()

    h.loaded['/gizmos/home'] = null
    await pass(LONG)
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    expect(openDocument).not.toHaveBeenCalled()
})

it('opens no document while something else answers for the server', async () => {
    h.load.mockImplementation(async () => null)
    server.mockImplementation(async () => new Response('Bad gateway', { status: 502 }))
    land(HOME)
    await pass(LONG)
    server.mockImplementation(async () => new Response('<h1>Sign in to this network</h1>'))
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
})

it('opens the page as a document when the server answers again and the file is gone', async () => {
    h.load.mockImplementation(async () => null)
    server.mockImplementation(IS_DOWN)
    land(HOME)
    await pass(LONG)
    server.mockImplementation(ANSWERS)
    await pass(LONG)
    expect(openDocument).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

/** The user presses a link whose file is not there. The path of One stays until it comes. */
function pressSlowLink() {
    const file = holdFile()
    openPage('/widgets' as Href)
    return file
}

it('opens no document while the page that the user chose is on its way', async () => {
    h.load.mockImplementation(async () => null)
    const { rerender } = land(null)
    pressSlowLink()
    rerender({ target: HOME })
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
})

it('does not move the user while the page that they chose is on its way', async () => {
    const { rerender } = land(null)
    const chosen = pressSlowLink()
    rerender({ target: HOME })
    await pass(LONG)
    expect(h.replace).not.toHaveBeenCalled()
    h.push.mockImplementationOnce((href: string) => tell(href))
    await chosen.arrive()
    await pass(LONG)
    expect(h.push).toHaveBeenCalledExactlyOnceWith('/widgets')
    expect(h.replace).not.toHaveBeenCalled()
})

// One loads the module of the page in its move, after the files that `openPage` waits for
it('opens no document while One opens the page that the user chose', async () => {
    h.load.mockImplementation(async () => null)
    land(HOME)
    const chosen = pressSlowLink()
    const move = Promise.withResolvers<void>()
    h.push.mockImplementationOnce(async (href: string) => {
        await move.promise
        tell(href)
    })
    await chosen.arrive()
    expect(h.push).toHaveBeenCalledOnce()
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
    move.resolve()
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
})

it('opens the page as a document when the load of the chosen page ended with no page', async () => {
    h.load.mockImplementation(async () => null)
    land(HOME)
    const chosen = pressSlowLink()
    await pass(LONG)
    // A guard of unsaved work can hold the move
    await chosen.arrive()
    expect(h.push).toHaveBeenCalledOnce()
    await pass(LONG)
    expect(openDocument).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('opens the page as a document when the user pressed Back after the chosen page came', async () => {
    h.load.mockImplementation(async () => null)
    land(HOME)
    const chosen = pressSlowLink()
    h.push.mockImplementationOnce((href: string) => tell(href))
    await chosen.arrive()
    await pass(LONG)
    expect(openDocument).not.toHaveBeenCalled()
    h.pathname = '/gizmos'
    await pass(LONG)
    expect(openDocument).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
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

it('knows the end of its move while One has only a part of the path', () => {
    land('/widgets/one/home' as Href)
    // One tells the new state before it has it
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

it('ends the note of its move when the user comes back to the landing page', () => {
    land('/widgets/one/home' as Href)
    tell('/widgets')
    tell('/gizmos')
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

describe('on native', () => {
    beforeEach(() => setOS('android'))
    afterEach(() => {
        setOS('web')
        h.loadModule.mockReset()
    })

    /** The module of the page comes only when the test calls `arrive` or `fail`. */
    function holdModule() {
        const { promise, resolve, reject } = Promise.withResolvers<void>()
        h.loadModule.mockImplementation(() => {
            throw promise
        })
        return {
            arrive: () => act(async () => resolve()),
            fail: () => act(async () => reject(new Error('no module'))),
        }
    }

    it('moves at once when the module of the page is there', () => {
        h.loadModule.mockReturnValue({})
        mount(HOME)
        expect(h.loadModule).toHaveBeenCalledOnce()
        expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    })

    it('moves one time, when the module of the page came', async () => {
        const { arrive } = holdModule()
        land(HOME)
        await pass(LONG)
        expect(h.replace).not.toHaveBeenCalled()
        await arrive()
        await pass(LONG)
        expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    })

    it('does not move a user who went to another page before the module came', async () => {
        const { arrive } = holdModule()
        land(HOME)
        h.pathname = '/widgets'
        await arrive()
        await pass(LONG)
        expect(h.replace).not.toHaveBeenCalled()
    })

    it('does not move the user after the landing page went away', async () => {
        const { arrive } = holdModule()
        const { unmount } = land(HOME)
        expect(h.replace).not.toHaveBeenCalled()
        unmount()
        await arrive()
        expect(h.replace).not.toHaveBeenCalled()
    })

    // The user must not stay on the landing page
    it('moves the user also when the module does not come', async () => {
        const { fail } = holdModule()
        land(HOME)
        expect(h.replace).not.toHaveBeenCalled()
        await fail()
        expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    })

    it('moves the user also when the module has an error', () => {
        h.loadModule.mockImplementation(() => {
            throw new Error('the module has an error')
        })
        mount(HOME)
        expect(h.loadModule).toHaveBeenCalledOnce()
        expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
    })
})
