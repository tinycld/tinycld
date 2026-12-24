// @vitest-environment happy-dom
//
// The email dialog with the proof dialog in it, when the user goes to another page. On web the page goes with its
// dialogs, so no e2e reaches this. On native the page stays mounted below the next one.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { EmailDialog } from '@tinycld/core/client/internal/components/settings/profile/EmailDialog'
import { type ErrorNotice, onErrorNotice } from '@tinycld/core/client/internal/lib/error-notice'
import { currentDb, type Db } from '@tinycld/core/client/lib/data'
import { DbProvider } from '@tinycld/core/client/lib/data-context'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, startSession } from '@tinycld/core/client/lib/session'
import { resetScopes } from '@tinycld/core/client/lib/shortcuts/scopes'
import { OverlayProvider } from '@tinycld/core/client/ui/overlay'
import { resetLayers } from '@tinycld/core/client/ui/overlay/layer-stack'
import { useState } from 'react'
import { Platform, TextInput as RNTextInput } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { h } from '../../../../../../../tests/element'

const page = vi.hoisted(() => {
    const listeners = new Set<() => void>()
    return {
        pathname: '/profile',
        subscribe: (listener: () => void) => {
            listeners.add(listener)
            return () => {
                listeners.delete(listener)
            }
        },
        open: (pathname: string) => {
            page.pathname = pathname
            for (const listener of [...listeners]) listener()
        },
    }
})
vi.mock('@tinycld/core/client/lib/use-url', async () => {
    const { useSyncExternalStore } = await import('react')
    const urlOf = (pathname: string) => ({ pathname, params: {}, href: pathname })
    const readCommitted = () => urlOf(page.pathname)
    return {
        useUrl: () => urlOf(useSyncExternalStore(page.subscribe, () => page.pathname)),
        useReadCommittedUrl: () => readCommitted,
    }
})
vi.mock('one', async () => ({
    ...(await import('../../../../../../../tests/focus-effect')),
    One: { Storage: globalThis.localStorage },
    useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

const USER = { id: 'the-user', name: 'Ada Test', email: 'ada@example.com', role: 'member' }
const NEW_EMAIL = 'new@example.com'

const refusal = (status: number, code: string) =>
    Response.json({ error: { code, message: 'text of the server' } }, { status })

/** The routes that the two dialogs use. The first request of a new email needs a proof, and each proof waits for `answer`. */
function startFakeServer() {
    const asked: string[] = []
    let answerProof = (_answer: Response) => {}
    const answers: Record<string, () => Response | Promise<Response>> = {
        '/api/auth/sign-in': () =>
            Response.json({
                accessToken: 'token',
                expiresAt: Date.now() + 3_600_000,
                user: USER,
                session: { id: 'the-session' },
            }),
        '/api/auth/me': () => Response.json({ hasPassword: true, mfa: { enrolled: false } }),
        '/api/auth/email/change/request': () => {
            const isFirst = asked.filter(path => path.endsWith('/change/request')).length === 1
            return isFirst ? refusal(403, 'reauth_required') : new Response(null, { status: 202 })
        },
        '/api/auth/reauth': () =>
            new Promise(resolve => {
                answerProof = resolve
            }),
    }
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
        const { pathname } = new URL(String(input))
        asked.push(pathname)
        return answers[pathname]?.() ?? refusal(404, 'not_found')
    })
    return {
        requests: () => asked.filter(path => path.endsWith('/change/request')).length,
        proofs: () => asked.filter(path => path.endsWith('/reauth')).length,
        answer: (answer: Response) => act(async () => answerProof(answer)),
    }
}

// No connection: the dialogs read no record
class ClosedSocket extends EventTarget {
    readyState = 0
    send() {}
    close() {}
}

const webOS = Platform.OS
let server: ReturnType<typeof startFakeServer>
let notices: ErrorNotice[] = []
let stopNotices = () => {}

beforeEach(async () => {
    vi.stubGlobal('WebSocket', ClosedSocket)
    server = startFakeServer()
    // As a page of the app does
    startSession()
    setActiveServer('http://127.0.0.1:9')
    await currentSession()?.signIn(USER.email, 'a password')
    notices = []
    stopNotices = onErrorNotice(notice => notices.push(notice))
    Platform.OS = 'ios'
    // React Native Web has this function only with its older name
    const state = RNTextInput.State as unknown as Record<string, () => unknown>
    state.currentlyFocusedInput = () => state.currentlyFocusedField()
})

afterEach(async () => {
    cleanup()
    stopNotices()
    resetLayers()
    resetScopes()
    page.pathname = '/profile'
    Platform.OS = webOS
    // The fake server stays: with none chosen, the app asks the origin of the page, and that request would be a real one
    await currentSession()?.auth.signOut()
})

function isShown(testID: string) {
    const element = screen.queryByTestId(testID)
    if (!element) return false
    for (let at: Element | null = element; at; at = at.parentElement) {
        if (getComputedStyle(at).display === 'none') return false
    }
    return true
}

const type = (testID: string, value: string) =>
    fireEvent.change(screen.getByTestId(testID), { target: { value } })
const press = (testID: string) => fireEvent.click(screen.getByTestId(testID))

/** The two dialogs, one above the other, as the profile screen has them. */
async function openBoth() {
    const onRequested = vi.fn()
    function Owner() {
        const [isOpen, setIsOpen] = useState(true)
        return h(EmailDialog, {
            title: 'Change email',
            isOpen,
            email: USER.email,
            onClose: () => setIsOpen(false),
            onRequested: (email: string) => {
                onRequested(email)
                setIsOpen(false)
            },
            onRestoreFocus: () => {},
        })
    }
    const db = currentDb() as Db
    const app = h(OverlayProvider, null, h(DbProvider, { db }, h(Owner)))
    render(h(GestureHandlerRootView, null, app))
    type('new-email', NEW_EMAIL)
    press('new-email-send')
    await vi.waitFor(() => expect(isShown('reauth-password')).toBe(true))
    return { onRequested }
}

async function sendProof() {
    type('reauth-password', 'a password')
    press('reauth-submit')
    await vi.waitFor(() => expect(server.proofs()).toBe(1))
}

const leave = () => act(() => page.open('/gizmos'))

const untilBothGone = () =>
    vi.waitFor(() => {
        expect(screen.queryByTestId('reauth-password')).toBeNull()
        expect(screen.queryByTestId('new-email')).toBeNull()
    })

test('a navigation closes both dialogs, and the request does not go again', async () => {
    const { onRequested } = await openBoth()
    leave()
    await untilBothGone()
    expect(server.requests()).toBe(1)
    expect(onRequested).not.toHaveBeenCalled()
    expect(notices).toEqual([])
})

test('while the server checks the proof both hide, and the end of the save closes them', async () => {
    const { onRequested } = await openBoth()
    await sendProof()
    leave()
    await vi.waitFor(() => {
        expect(isShown('reauth-password')).toBe(false)
        expect(isShown('new-email')).toBe(false)
    })
    act(() => page.open('/profile'))
    expect(isShown('reauth-password')).toBe(false)

    await server.answer(Response.json({ provedAt: 1, validUntil: 2 }))
    await untilBothGone()
    expect(server.requests()).toBe(2)
    expect(onRequested).toHaveBeenCalledExactlyOnceWith(NEW_EMAIL)
    expect(notices).toEqual([])
})

test('a proof that the server refuses after the user left is a message, and takes no focus', async () => {
    const { onRequested } = await openBoth()
    await sendProof()
    leave()
    await vi.waitFor(() => expect(isShown('reauth-password')).toBe(false))
    const focused = vi.spyOn(HTMLElement.prototype, 'focus')
    await server.answer(refusal(401, 'invalid_credentials'))
    await untilBothGone()
    expect(notices.map(({ body }) => body)).toEqual(['Password: That password is not correct.'])
    expect(focused).not.toHaveBeenCalled()
    focused.mockRestore()
    expect(server.requests()).toBe(1)
    expect(onRequested).not.toHaveBeenCalled()
})
