// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import {
    forgetLinkToken,
    keepLink,
    lateLinkPage,
    type TokenLink,
    takeRootEnd,
} from '@tinycld/core/client/internal/lib/link-token'
import { useLateLink } from '@tinycld/core/client/internal/lib/use-late-link'
import { afterEach, expect, test, vi } from 'vitest'

const RESET: TokenLink = { page: '/a/reset-password', token: 'x', server: null }
const INVITE: TokenLink = { page: '/a/accept-invite', token: 'y', server: null }

/** The app on the page `/`, before One can navigate. */
function startApp() {
    let isReady = false
    const listeners = new Set<() => void>()
    const container = {
        isReady: () => isReady,
        addListener: (_type: 'ready', listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
        },
    }
    const replace = vi.fn<(page: string) => void>()
    const { rerender, unmount } = renderHook(
        ({ pathname }) => useLateLink({ container, pathname, replace }),
        { initialProps: { pathname: '/' } }
    )
    const becomeReady = () =>
        act(() => {
            isReady = true
            for (const listener of listeners) listener()
        })
    return { replace, becomeReady, unmount, goTo: (pathname: string) => rerender({ pathname }) }
}

afterEach(() => {
    cleanup()
    forgetLinkToken()
})

test('the page of a link that came too early opens when One is ready', () => {
    const app = startApp()
    act(() => void keepLink(RESET, { isLate: true }))
    expect(app.replace).not.toHaveBeenCalled()
    app.becomeReady()
    expect(app.replace.mock.calls).toEqual([['/a/reset-password']])
})

test('another page that opens first does not hide the late link', () => {
    keepLink(RESET, { isLate: true })
    const app = startApp()
    app.becomeReady()
    app.goTo('/a/connect')
    expect(app.replace).toHaveBeenCalledTimes(2)
    expect(app.replace).toHaveBeenLastCalledWith('/a/reset-password')
})

test('the user can leave the page of a late link', () => {
    keepLink(RESET, { isLate: true })
    const app = startApp()
    app.becomeReady()
    app.goTo('/a/reset-password')
    expect(lateLinkPage()).toBeNull()
    app.goTo('/')
    expect(app.replace).toHaveBeenCalledTimes(1)
})

test('only the end of the root counts as one, not the moment when One is ready', () => {
    keepLink(RESET)
    const app = startApp()
    app.becomeReady()
    expect(takeRootEnd()).toBe(false)
    app.unmount()
    expect(takeRootEnd()).toBe(true)
    expect(takeRootEnd()).toBe(false)
})

test('One opens a link that comes when it is ready, and nothing opens after "Cancel"', () => {
    const app = startApp()
    app.becomeReady()
    act(() => void keepLink(RESET))
    expect(app.replace).not.toHaveBeenCalled()

    // The answer of the first read came after One stopped its wait
    act(() => void keepLink(INVITE, { isLate: true }))
    expect(app.replace.mock.calls).toEqual([['/a/accept-invite']])
    forgetLinkToken()
    app.goTo('/a/connect')
    expect(app.replace).toHaveBeenCalledTimes(1)
})
