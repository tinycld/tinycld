// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { router, setNavigating, setRouterPathname } from '../../../tests/expo-router-stub'
import { useLandingRedirect } from '../../lib/landing-redirect'
import { noteReaderPress } from '../../lib/reader-press'

afterEach(cleanup)

beforeEach(() => {
    router.replace.mockClear()
    setNavigating(false)
    setRouterPathname('/a/boards')
})

describe('useLandingRedirect', () => {
    it('waits for the target, then replaces the landing route with it', () => {
        const { rerender } = renderHook(({ href }) => useLandingRedirect('/a/boards', href), {
            initialProps: { href: null as string | null },
        })
        expect(router.replace).not.toHaveBeenCalled()
        rerender({ href: '/a/boards/HOME' })
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME', {
            inTransition: false,
        })
    })

    it('is cancelled by a navigation the reader starts before it lands', () => {
        const { rerender } = renderHook(({ href }) => useLandingRedirect('/a/boards', href), {
            initialProps: { href: null as string | null },
        })
        // The reader clicks Settings: the push is queued, the URL has not moved yet.
        act(() => setNavigating(true))
        rerender({ href: '/a/boards/HOME' })
        expect(router.replace).not.toHaveBeenCalled()
        // The push lands.
        act(() => {
            setRouterPathname('/a/settings')
            setNavigating(false)
        })
        rerender({ href: '/a/boards/HOME' })
        expect(router.replace).not.toHaveBeenCalled()
    })

    it('lands again when the reader comes back to the landing route', () => {
        setRouterPathname('/a/settings')
        renderHook(() => useLandingRedirect('/a/boards', '/a/boards/HOME'))
        expect(router.replace).not.toHaveBeenCalled()
        act(() => setRouterPathname('/a/boards'))
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME', {
            inTransition: false,
        })
    })

    it('is cancelled by any press after the landing started, even one that does not navigate', () => {
        const { rerender } = renderHook(({ href }) => useLandingRedirect('/a/boards', href), {
            initialProps: { href: null as string | null },
        })
        noteReaderPress()
        rerender({ href: '/a/boards/HOME' })
        expect(router.replace).not.toHaveBeenCalled()
    })

    it('is cancelled by a press between two landing steps', () => {
        act(() => setRouterPathname('/'))
        renderHook(() => useLandingRedirect('/', '/a/boards'))
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards', { inTransition: false })
        router.replace.mockClear()
        // The reader presses before the next landing route has mounted.
        noteReaderPress()
        act(() => setRouterPathname('/a/boards'))
        renderHook(() => useLandingRedirect('/a/boards', '/a/boards/HOME'))
        expect(router.replace).not.toHaveBeenCalled()
    })

    it('is not cancelled by a press made before the landing started', () => {
        noteReaderPress()
        const { result } = renderHook(() => useLandingRedirect('/a/boards', '/a/boards/HOME'))
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME', {
            inTransition: false,
        })
        expect(result.current.isCancelled).toBe(false)
    })

    it('reports a cancel by a press, so the landing route can offer a way on', () => {
        const { result, rerender } = renderHook(
            ({ href }) => useLandingRedirect('/a/boards', href),
            { initialProps: { href: null as string | null } }
        )
        expect(result.current.isCancelled).toBe(false)
        act(() => noteReaderPress())
        expect(result.current.isCancelled).toBe(true)
        rerender({ href: '/a/boards/HOME' })
        expect(router.replace).not.toHaveBeenCalled()
        expect(result.current.isCancelled).toBe(true)
        // Leaving the landing route ends the landing.
        act(() => setRouterPathname('/a/settings'))
        expect(result.current.isCancelled).toBe(false)
    })

    it('does not report a press after the redirect was sent as a cancel', () => {
        const { result } = renderHook(() => useLandingRedirect('/a/boards', '/a/boards/HOME'))
        expect(router.replace).toHaveBeenCalledOnce()
        act(() => noteReaderPress())
        expect(result.current.isCancelled).toBe(false)
    })

    // The landing route stays mounted (frozen) after it is left. It must not
    // render again on every press anywhere in the app once its landing is
    // over, whether it was sent or cancelled.
    it('stops listening to presses once the landing was sent', () => {
        let renders = 0
        renderHook(() => {
            renders += 1
            return useLandingRedirect('/a/boards', '/a/boards/HOME')
        })
        expect(router.replace).toHaveBeenCalledOnce()
        const settled = renders
        act(() => {
            noteReaderPress()
            noteReaderPress()
        })
        expect(renders).toBe(settled)
    })

    it('stops listening to presses once a press cancelled the landing', () => {
        let renders = 0
        const { result } = renderHook(() => {
            renders += 1
            return useLandingRedirect('/a/boards', null)
        })
        act(() => noteReaderPress())
        expect(result.current.isCancelled).toBe(true)
        const settled = renders
        act(() => {
            noteReaderPress()
            noteReaderPress()
        })
        expect(renders).toBe(settled)
        expect(result.current.isCancelled).toBe(true)
    })
})
