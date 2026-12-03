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
        renderHook(() => useLandingRedirect('/a/boards', '/a/boards/HOME'))
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME', {
            inTransition: false,
        })
    })
})
