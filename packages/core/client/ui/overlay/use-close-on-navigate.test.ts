// @vitest-environment happy-dom
import { render } from '@testing-library/react'
import {
    endLandingMove,
    forgetLandingStep,
    noteLandingStep,
} from '@tinycld/core/client/internal/lib/landing-step'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { afterEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../tests/element'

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
const useUrl = vi.hoisted(() => vi.fn())
vi.mock('@tinycld/core/client/lib/use-url', () => ({
    useUrl: useUrl.mockImplementation(() => ({ pathname, params: {}, href: pathname })),
    useReadCommittedUrl: () => readCommittedUrl,
}))

afterEach(() => {
    pathname = '/cogs'
    committed = null
    forgetLandingStep('/cogs')
    forgetLandingStep('/gizmos')
    for (const path of ['/gizmos', '/gizmos/home']) endLandingMove(path)
    useUrl.mockClear()
})

interface OverlayProps {
    isOpen?: boolean
    onClose?: () => void
    closesOnNavigate?: boolean
    keepsDraft?: boolean
}

/** Of the last render. */
let isAbandoned = false

function Overlay({ isOpen = true, onClose, closesOnNavigate, keepsDraft }: OverlayProps) {
    const overlay = useCloseOnNavigate(isOpen, onClose, closesOnNavigate, keepsDraft)
    isAbandoned = overlay.isAbandoned
    return overlay.watcher
}

function renderOverlay(props: OverlayProps) {
    const { rerender } = render(h(Overlay, { ...props }))
    return (next: OverlayProps = props) => rerender(h(Overlay, { ...next }))
}

// A drawer that mounts open as part of a navigation (a screen opened with its
// details panel showing) first renders while useUrl still answers the route
// being left. That stale path must not become the baseline, or the next
// render, with the real path, reads as a navigation away and closes it.
test('does not close when it mounts open during a navigation', () => {
    const onClose = vi.fn()
    pathname = '/widgets/1'
    committed = '/gizmos'
    const rerender = renderOverlay({ onClose })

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
    renderOverlay({ onClose })
    expect(onClose).not.toHaveBeenCalled()
})

test('closes when the route changes while open', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/gizmos'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('does not close or read the address while the drawer is shut, even across navigation', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ isOpen: false, onClose })

    pathname = '/gizmos'
    rerender()
    expect(onClose).not.toHaveBeenCalled()
    expect(useUrl).not.toHaveBeenCalled()
})

test('re-baselines on reopen: opening on a new route does not immediately close', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ isOpen: true, onClose })

    // Close the drawer, then navigate elsewhere while closed.
    rerender({ isOpen: false, onClose })
    pathname = '/sprockets'
    rerender({ isOpen: false, onClose })
    expect(onClose).not.toHaveBeenCalled()

    // Reopening on the new route must treat it as the fresh baseline, not fire.
    rerender({ isOpen: true, onClose })
    expect(onClose).not.toHaveBeenCalled()

    // ...and a subsequent navigation away from that route still closes it.
    pathname = '/doodads'
    rerender({ isOpen: true, onClose })
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('compares with the path where `closesOnNavigate` becomes true', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose, closesOnNavigate: false })
    pathname = '/gizmos'
    rerender()
    rerender({ onClose, closesOnNavigate: true })
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/doodads'
    rerender({ onClose, closesOnNavigate: true })
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('stays open when the app sends the user on, and closes at the next change', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    noteLandingStep('/cogs', '/gizmos')
    pathname = '/gizmos'
    rerender()
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/doodads'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

// One render on the way from `/` to `/a/settings` gets `/a`, and the container has the full path by then
test('stays open when a render on the way gets only a part of the new path', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    noteLandingStep('/cogs', '/gizmos/home')
    pathname = '/gizmos'
    committed = '/gizmos/home'
    rerender()
    pathname = '/gizmos/home'
    rerender()
    expect(onClose).not.toHaveBeenCalled()
})

test('stays open when it opens while the container has only a part of the new path', () => {
    const onClose = vi.fn()
    noteLandingStep('/cogs', '/gizmos/home')
    pathname = '/gizmos'
    const rerender = renderOverlay({ onClose })
    pathname = '/gizmos/home'
    rerender()
    expect(onClose).not.toHaveBeenCalled()

    pathname = '/doodads'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('closes when the user goes on from the outer page after the move of the app', () => {
    noteLandingStep('/cogs', '/gizmos/home')
    endLandingMove('/gizmos/home')
    const onClose = vi.fn()
    pathname = '/gizmos'
    const rerender = renderOverlay({ onClose })
    pathname = '/gizmos/home'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('stays open through two landing pages', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    noteLandingStep('/cogs', '/gizmos')
    pathname = '/gizmos'
    rerender()
    noteLandingStep('/gizmos', '/gizmos/home')
    pathname = '/gizmos/home'
    rerender()
    expect(onClose).not.toHaveBeenCalled()
})

test('closes when the user goes to another page than the app was about to open', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    noteLandingStep('/cogs', '/gizmos')
    pathname = '/doodads'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('closes when the user makes the same move on a later visit of the landing page', () => {
    noteLandingStep('/cogs', '/gizmos')
    forgetLandingStep('/cogs')
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose })
    pathname = '/gizmos'
    rerender()
    expect(onClose).toHaveBeenCalledTimes(1)
})

test('a draft shows again when the way back ends after a landing page', () => {
    const onClose = vi.fn()
    const rerender = renderOverlay({ onClose, keepsDraft: true })
    pathname = '/doodads'
    rerender()
    expect(isAbandoned).toBe(true)

    // The landing page of the overlay sends the user on before a render gets its own path
    noteLandingStep('/cogs', '/gizmos')
    pathname = '/gizmos'
    rerender()
    expect(isAbandoned).toBe(false)
    expect(onClose).not.toHaveBeenCalled()
})

test('a hidden draft shows when `closesOnNavigate` becomes false', () => {
    const rerender = renderOverlay({ keepsDraft: true })
    pathname = '/doodads'
    rerender()
    expect(isAbandoned).toBe(true)
    rerender({ keepsDraft: true, closesOnNavigate: false })
    expect(isAbandoned).toBe(false)
})

test('tolerates a missing onClose', () => {
    const rerender = renderOverlay({})
    pathname = '/gizmos'
    expect(() => rerender()).not.toThrow()
})

test('uses the latest onClose without re-arming on identity change', () => {
    const first = vi.fn()
    const second = vi.fn()
    const rerender = renderOverlay({ onClose: first })

    // Swap the callback identity without navigating — must not fire either one.
    rerender({ onClose: second })
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()

    // Now navigate: only the latest callback runs.
    pathname = '/gizmos'
    rerender({ onClose: second })
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
})
