// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react'
import { useLandingRedirect } from '@tinycld/core/client/lib/landing-redirect'
import type { Href } from 'one'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ pathname: '/gizmos', replace: vi.fn() }))

vi.mock('one', () => ({
    router: { replace: h.replace },
    useActiveParams: () => ({}),
    useNavigationContainerRef: () => ({ addListener: () => () => {}, isReady: () => false }),
    usePathname: () => h.pathname,
    useUnstableGlobalHref: () => h.pathname,
}))

beforeEach(() => {
    h.pathname = '/gizmos'
    h.replace.mockClear()
})
afterEach(cleanup)

const land = (first: Href | null) =>
    renderHook(({ target }) => useLandingRedirect('/gizmos', target), {
        initialProps: { target: first },
    })

it('sends nothing while the target is not known', () => {
    const { rerender } = land(null)
    rerender({ target: null })
    expect(h.replace).not.toHaveBeenCalled()
})

it('sends a target that comes late, one time', () => {
    const { rerender } = land(null)
    rerender({ target: '/gizmos/home' as Href })
    rerender({ target: '/gizmos/home' as Href })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})

it('does not move a user who went to another page before the target came', () => {
    const { rerender } = land(null)
    h.pathname = '/a/settings'
    rerender({ target: '/gizmos/home' as Href })
    expect(h.replace).not.toHaveBeenCalled()
})

it('does not send an equal object again on a new render', () => {
    const target = () => ({ pathname: '/gizmos/[id]', params: { id: 'g1' } }) as unknown as Href
    const { rerender } = land(target())
    rerender({ target: target() })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith(target())
})

it('sends again when the user comes back to the landing page', () => {
    h.pathname = '/a/settings'
    const { rerender } = land('/gizmos/home' as Href)
    expect(h.replace).not.toHaveBeenCalled()
    h.pathname = '/gizmos'
    rerender({ target: '/gizmos/home' as Href })
    expect(h.replace).toHaveBeenCalledExactlyOnceWith('/gizmos/home')
})
