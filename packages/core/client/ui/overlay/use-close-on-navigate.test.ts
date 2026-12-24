// @vitest-environment happy-dom
import { IsFocusedContext } from '@react-navigation/native'
import { act, render } from '@testing-library/react'
import {
    endLandingMove,
    forgetLandingStep,
    noteLandingStep,
} from '@tinycld/core/client/internal/lib/landing-step'
import { log } from '@tinycld/core/client/lib/logger'
import { useCloseOnNavigate } from '@tinycld/core/client/ui/overlay/use-close-on-navigate'
import { useEffect, useLayoutEffect, useState, useTransition } from 'react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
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

describe('an owner that still refuses', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.spyOn(log, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.restoreAllMocks()
    })
    /** So that a test ends when the page would not. */
    const TOO_MANY = 500
    const wait = (seconds: number, step = 100) => {
        for (let ms = 0; ms < seconds * 1000; ms += step) act(() => vi.advanceTimersByTime(step))
    }
    /** One each 1.6 s, and those of the start, when the pause still grows. */
    const mostIn = (seconds: number) => 5 + Math.ceil(seconds / 1.6)

    // Each question makes four renders here, one in the other. React throws at 50 of them
    test('gets not more than one question each 1.6 s when its refusal renders it, and React no error', () => {
        const printed = vi.spyOn(console, 'error').mockImplementation(() => {})
        const asked = vi.fn()
        function Owner() {
            const [refusals, setRefusals] = useState(0)
            const [title, setTitle] = useState(0)
            const [height, setHeight] = useState(0)
            const [shadow, setShadow] = useState(0)
            useLayoutEffect(() => setTitle(refusals), [refusals])
            useLayoutEffect(() => setHeight(title), [title])
            useLayoutEffect(() => setShadow(height), [height])
            const refuse = () => {
                asked()
                if (asked.mock.calls.length < TOO_MANY) setRefusals(n => n + 1)
            }
            return h('i', { title: String(shadow) }, h(Overlay, { onClose: refuse }))
        }
        const { rerender } = render(h(Owner))
        pathname = '/gizmos'
        rerender(h(Owner))
        expect(asked).toHaveBeenCalledOnce()
        wait(10)
        expect(log.warn).not.toHaveBeenCalled()
        wait(110)
        expect(asked.mock.calls.length).toBeGreaterThan(5)
        expect(asked.mock.calls.length).toBeLessThanOrEqual(mostIn(120))
        expect(printed).not.toHaveBeenCalled()
        expect(log.warn).toHaveBeenCalledOnce()
    })

    // Its page is a left one, so each open is a new session that is abandoned from its start
    test('does not hang when it opens its overlay again at each close', () => {
        const printed = vi.spyOn(console, 'error').mockImplementation(() => {})
        const asked = vi.fn()
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            useLayoutEffect(() => {
                if (!isOpen && asked.mock.calls.length < TOO_MANY) setIsOpen(true)
            }, [isOpen])
            const close = () => {
                asked()
                setIsOpen(false)
            }
            return h(Overlay, { isOpen, onClose: close })
        }
        render(h(IsFocusedContext.Provider, { value: false }, h(Owner)))
        expect(asked).toHaveBeenCalledOnce()
        wait(60)
        expect(asked.mock.calls.length).toBeLessThanOrEqual(mostIn(60))
        expect(printed).not.toHaveBeenCalled()
    })

    /** Its save runs until `end`. Each question counts, and the first one after the end closes. */
    function savingOwner() {
        const owner = { asked: 0, isOpen: true, end: () => {}, begin: () => {} }
        const close = (isBusy: boolean, setIsOpen: (isOpen: boolean) => void) => {
            owner.asked += 1
            if (!isBusy) setIsOpen(false)
        }
        return { owner, close }
    }

    // React keeps the transition open for the time of the save, so no other transition can end in it
    test('closes after a save in `useTransition`', async () => {
        const { owner, close } = savingOwner()
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const [isSaving, startSaving] = useTransition()
            owner.isOpen = isOpen
            owner.begin = () =>
                startSaving(async () => {
                    await new Promise<void>(resolve => {
                        owner.end = resolve
                    })
                })
            return h(Overlay, { isOpen, onClose: () => close(isSaving, setIsOpen) })
        }
        const { rerender } = render(h(Owner))
        await act(async () => owner.begin())
        pathname = '/gizmos'
        rerender(h(Owner))
        wait(5)
        expect(owner.isOpen).toBe(true)

        await act(async () => owner.end())
        wait(2)
        expect(owner.isOpen).toBe(false)
    })

    test('gets its questions also when its page renders each 50 ms', () => {
        const { owner, close } = savingOwner()
        let isSaving = true
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const [tick, setTick] = useState(0)
            owner.isOpen = isOpen
            useEffect(() => {
                const interval = setInterval(() => setTick(n => n + 1), 50)
                return () => clearInterval(interval)
            }, [])
            const overlay = h(Overlay, { isOpen, onClose: () => close(isSaving, setIsOpen) })
            return h('i', { title: String(tick) }, overlay)
        }
        const { rerender } = render(h(Owner))
        pathname = '/gizmos'
        rerender(h(Owner))
        wait(10, 50)
        expect(owner.asked).toBeGreaterThan(5)
        expect(owner.asked).toBeLessThanOrEqual(mostIn(10))

        isSaving = false
        wait(2, 50)
        expect(owner.isOpen).toBe(false)
    })

    test('closes when its save ends during the third question', () => {
        const { owner, close } = savingOwner()
        function Owner() {
            const [isOpen, setIsOpen] = useState(true)
            const [isSaving, setIsSaving] = useState(true)
            const [, setRefusals] = useState(0)
            owner.isOpen = isOpen
            const onClose = () => {
                close(isSaving, setIsOpen)
                setRefusals(n => n + 1)
                if (owner.asked === 3) setIsSaving(false)
            }
            return h(Overlay, { isOpen, onClose })
        }
        const { rerender } = render(h(Owner))
        pathname = '/gizmos'
        rerender(h(Owner))
        wait(5)
        expect(owner.isOpen).toBe(false)
        expect(owner.asked).toBe(4)
    })

    test('gets the question after its last render, also after hours of progress', () => {
        let isSaving = true
        const closes = vi.fn()
        const onClose = () => {
            if (!isSaving) closes()
        }
        const rerender = renderOverlay({ onClose })
        pathname = '/gizmos'
        rerender()
        for (let step = 0; step < 200; step++) {
            wait(step % 5)
            rerender()
        }
        isSaving = false
        rerender()
        wait(2)
        expect(closes).toHaveBeenCalledOnce()
        // A save as long as this one gives the warning too, one time: its text says so
        expect(log.warn).toHaveBeenCalledOnce()
    })

    // The question can run after the end of the save, and before the render that shows it to the owner
    test('gets one more question when its save ends during a question', () => {
        const closes = vi.fn()
        const asked = vi.fn()
        function Owner() {
            const [isSaving, setIsSaving] = useState(true)
            const [isOpen, setIsOpen] = useState(true)
            const onClose = () => {
                asked()
                if (isSaving) return setIsSaving(false)
                closes()
                setIsOpen(false)
            }
            return h(Overlay, { isOpen, onClose })
        }
        const { rerender } = render(h(Owner))
        pathname = '/gizmos'
        rerender(h(Owner))
        wait(5)
        expect(asked).toHaveBeenCalledTimes(2)
        expect(closes).toHaveBeenCalledOnce()
    })

    test('gets no question from a pause when the answer needs no render', () => {
        const onClose = vi.fn()
        const rerender = renderOverlay({ onClose })
        pathname = '/gizmos'
        rerender()
        wait(60)
        expect(onClose).toHaveBeenCalledOnce()
    })

    test('gets the question at once for an overlay that the user opens again', () => {
        const onClose = vi.fn()
        const rerender = renderOverlay({ onClose })
        pathname = '/gizmos'
        rerender()
        rerender({ isOpen: false, onClose })
        rerender()
        wait(5)
        expect(onClose).toHaveBeenCalledOnce()

        pathname = '/doodads'
        rerender()
        expect(onClose).toHaveBeenCalledTimes(2)
    })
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

test('a draft that shows on another page has that page as its own when `closesOnNavigate` is true again', () => {
    const rerender = renderOverlay({ keepsDraft: true })
    pathname = '/doodads'
    rerender()
    rerender({ keepsDraft: true, closesOnNavigate: false })
    rerender()
    expect(isAbandoned).toBe(false)

    pathname = '/cogs'
    rerender()
    expect(isAbandoned).toBe(true)
    pathname = '/doodads'
    rerender()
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
