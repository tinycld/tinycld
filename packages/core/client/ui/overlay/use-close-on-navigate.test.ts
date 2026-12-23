// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { afterEach, expect, test, vi } from 'vitest'

// Drive useUrl's pathname from a mutable module-level value so each test can
// simulate navigation by changing it between renders.
let pathname = '/cogs'
// The URL the navigation container has committed. null follows `pathname`;
// a test sets it to model the render of a navigation, when useUrl still
// answers the route being left.
let committed: string | null = null
const readCommittedUrl = () => {
    const path = committed ?? pathname
    return { pathname: path, params: {}, href: path }
}
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useUrl: () => ({ pathname, params: {}, href: pathname }),
    useReadCommittedUrl: () => readCommittedUrl,
}))

afterEach(() => {
    pathname = '/cogs'
    committed = null
})

// A drawer that mounts open as part of a navigation (a screen opened with its
// details panel showing) first renders while useUrl still answers the route
// being left. That stale path must not become the baseline, or the next
// render, with the real path, reads as a navigation away and closes it.
test('does not close when it mounts open during a navigation', () => {
    const onClose = vi.fn()
    pathname = '/widgets/1'
    committed = '/gizmos'
    const { rerender } = renderHook(() => useCloseOnNavigate(true, onClose))

    pathname = '/gizmos'
    committed = null
    rerender()
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/doodads'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('does not close on the initial mount (opened on the current route)', () => {
    const onClose = vi.fn()
    renderHook(() => useCloseOnNavigate(true, onClose))
    expect(onClose).not.toHaveBeenCalled()
})

test('closes when the route changes while open', () => {
    const onClose = vi.fn()
    const { rerender } = renderHook(() => useCloseOnNavigate(true, onClose))
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/gizmos'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('does not close while the drawer is shut, even across navigation', () => {
    const onClose = vi.fn()
    const { rerender } = renderHook(({ isOpen }) => useCloseOnNavigate(isOpen, onClose), {
        initialProps: { isOpen: false },
    })

    pathname = '/gizmos'
    rerender({ isOpen: false })
    expect(onClose).not.toHaveBeenCalled()
})

test('re-baselines on reopen: opening on a new route does not immediately close', () => {
    const onClose = vi.fn()
    const { rerender } = renderHook(({ isOpen }) => useCloseOnNavigate(isOpen, onClose), {
        initialProps: { isOpen: true },
    })

    // Close the drawer, then navigate elsewhere while closed.
    rerender({ isOpen: false })
    pathname = '/sprockets'
    rerender({ isOpen: false })
    expect(onClose).not.toHaveBeenCalled()

    // Reopening on the new route must treat it as the fresh baseline, not fire.
    rerender({ isOpen: true })
    expect(onClose).not.toHaveBeenCalled()

    // ...and a subsequent navigation away from that route still closes it.
    pathname = '/doodads'
    rerender({ isOpen: true })
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('compares with the path where `closesOnNavigate` becomes true', () => {
    const onClose = vi.fn()
    const { rerender } = renderHook(({ closes }) => useCloseOnNavigate(true, onClose, closes), {
        initialProps: { closes: false },
    })
    pathname = '/gizmos'
    rerender({ closes: false })
    rerender({ closes: true })
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/doodads'
    rerender({ closes: true })
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('tolerates a missing onClose', () => {
    const { rerender } = renderHook(() => useCloseOnNavigate(true, undefined))
    pathname = '/gizmos'
    expect(() => rerender()).not.toThrow()
})

test('uses the latest onClose without re-arming on identity change', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = renderHook(({ cb }) => useCloseOnNavigate(true, cb), {
        initialProps: { cb: first },
    })

    // Swap the callback identity without navigating — must not fire either one.
    rerender({ cb: second })
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()

    // Now navigate: only the latest callback runs.
    pathname = '/gizmos'
    rerender({ cb: second })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
})
