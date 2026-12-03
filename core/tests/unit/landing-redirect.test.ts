// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { router, setNavigating, setRouterPathname } from '../../../tests/expo-router-stub'
import { useLandingRedirect } from '../../lib/landing-redirect'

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
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME')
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
        expect(router.replace).toHaveBeenCalledExactlyOnceWith('/a/boards/HOME')
    })
})
