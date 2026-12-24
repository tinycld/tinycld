// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { isLandingStep } from '@tinycld/core/client/internal/lib/landing-step'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import type { Href } from 'one'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type OnState = (state: { routes: { name: string }[] }) => void

const h = vi.hoisted(() => ({
    pathname: '/gizmos',
    replace: vi.fn(),
    // No promise: the file of the page is there, or the app is native
    load: vi.fn<(href: string) => Promise<unknown> | undefined>(),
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
    routerStore: { preloadRoute: h.load },
    useActiveParams: () => ({}),
    useNavigationContainerRef: () => ({ addListener: () => () => {}, isReady: () => false }),
    usePathname: () => h.pathname,
    useUnstableGlobalHref: () => h.pathname,
}))

beforeEach(() => {
    h.pathname = '/gizmos'
    h.replace.mockClear()
    h.load.mockReset()
})
afterEach(() => {
    cleanup()
    expect(h.listeners.size).toBe(0)
})

const HOME = '/gizmos/home' as Href

const land = (first: Href | null) =>
    renderHook(({ target }) => useLandingRedirect('/gizmos', target), {
        initialProps: { target: first },
    })

/** The file of the next page comes only when the test calls `arrive`. */
function holdFile() {
    const { promise, resolve } = Promise.withResolvers<void>()
    h.load.mockReturnValue(promise)
    return { arrive: () => act(async () => resolve()) }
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
    land(HOME)
    for (const listener of h.listeners) listener({ routes: [{ name: 'widgets' }] })
    await arrive()
    expect(h.replace).not.toHaveBeenCalled()
})

it('does not move the user after the landing page went away', async () => {
    const { arrive } = holdFile()
    land(HOME).unmount()
    await arrive()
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
