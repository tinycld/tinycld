import { createTaps, TAP_WAIT_MS } from '@tinycld/core/client/internal/lib/notify/taps'
import { beforeEach, expect, test, vi } from 'vitest'

const A = 'https://a.example'
const B = 'https://b.example'
const PAGE = '/a/settings/about'

interface Response {
    notification: { request: { identifier: string; content: { data: Record<string, unknown> } } }
}

/** The native module keeps the taps until the app acknowledges them, also over a new start of the JavaScript. */
let pending: Response[]
let tell: () => void
const notifications = {
    getPendingResponses: () => [...pending],
    acknowledgeResponse: (id: string) => {
        pending = pending.filter(({ notification }) => notification.request.identifier !== id)
    },
    addResponseReceivedListener: (listener: () => void) => {
        tell = listener
        return { remove: () => {} }
    },
}

let current: string | null
/** Undefined: the app does not know it yet. */
let users: Record<string, string | null | undefined>
let now: number
const open = vi.fn()
const switchTo = vi.fn((url: string) => {
    current = url
    return true
})
let change: () => void

const start = () =>
    createTaps({
        notifications,
        read: () => ({ current, servers: [A, B], userOn: url => users[url] }),
        onChange: listener => {
            change = listener
        },
        open,
        switchTo,
        now: () => now,
    })

let made = 0
/** A press on a notification of the system. */
function tap(data: Record<string, unknown>) {
    made += 1
    pending.push({ notification: { request: { identifier: `n${made}`, content: { data } } } })
}

beforeEach(() => {
    pending = []
    current = A
    users = { [A]: 'u1', [B]: null }
    now = 0
    open.mockReset()
    switchTo.mockClear()
})

test('a tap in the running app opens its page one time', () => {
    start().setReady()
    tap({ user: 'u1', path: PAGE })
    tell()
    change()
    expect(open.mock.calls).toEqual([[PAGE]])
})

test('the tap that starts the app opens its page one time, also after a new start of the JavaScript', () => {
    tap({ user: 'u1', path: PAGE })
    users[A] = undefined
    const taps = start()
    // The listener can tell the same tap again
    tell()
    expect(open).not.toHaveBeenCalled()
    users[A] = 'u1'
    change()
    // The pages are not there yet
    expect(open).not.toHaveBeenCalled()
    taps.setReady()
    expect(open.mock.calls).toEqual([[PAGE]])

    start().setReady()
    expect(open).toHaveBeenCalledOnce()
})

test('a tap for another user opens no page', () => {
    start().setReady()
    tap({ user: 'u2', path: PAGE })
    tell()
    users[A] = 'u2'
    change()
    expect(open).not.toHaveBeenCalled()
})

test('a tap after a sign-out waits for its user, and another user does not get the page', () => {
    start().setReady()
    users[A] = null
    tap({ user: 'u1', path: PAGE })
    tell()
    expect(open).not.toHaveBeenCalled()
    users[A] = 'u2'
    change()
    users[A] = 'u1'
    change()
    expect(open).not.toHaveBeenCalled()

    users[A] = null
    tap({ user: 'u1', path: PAGE })
    tell()
    users[A] = 'u1'
    change()
    expect(open.mock.calls).toEqual([[PAGE]])
})

test('a tap does not wait for a sign-in much later', () => {
    start().setReady()
    users[A] = null
    tap({ user: 'u1', path: PAGE })
    tell()
    now = TAP_WAIT_MS + 1
    users[A] = 'u1'
    change()
    expect(open).not.toHaveBeenCalled()
})

test('a tap for the user of another saved server goes to that server first', () => {
    start().setReady()
    users[B] = 'u2'
    tap({ user: 'u2', path: PAGE })
    // The new server does not know its user at once
    switchTo.mockImplementationOnce(url => {
        current = url
        users[B] = undefined
        change()
        return true
    })
    tell()
    expect(switchTo.mock.calls).toEqual([[B]])
    expect(open).not.toHaveBeenCalled()
    users[B] = 'u2'
    change()
    expect(open.mock.calls).toEqual([[PAGE]])
})

test('a tap changes the server one time only', () => {
    start().setReady()
    users[B] = 'u2'
    tap({ user: 'u2', path: PAGE })
    switchTo.mockImplementationOnce(() => {
        // The user went back to the first server by hand
        current = A
        return true
    })
    tell()
    change()
    expect(switchTo).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
})

test('a tap for a server that refuses the switch, as one that is leaving, opens nothing', () => {
    start().setReady()
    users[B] = 'u2'
    users[A] = null
    tap({ user: 'u2', path: PAGE })
    switchTo.mockImplementationOnce(() => false)
    tell()
    // Also not when the same user id signs in on the server of the screen
    users[A] = 'u2'
    change()
    expect(switchTo).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
})

test('two servers with one user id: the notification of the app itself names its server', () => {
    start().setReady()
    users[B] = 'u1'
    tap({ user: 'u1', path: PAGE, server: B })
    tell()
    expect(switchTo.mock.calls).toEqual([[B]])
    // A push names none, and the server on the screen comes first
    current = A
    tap({ user: 'u1', path: PAGE })
    tell()
    expect(switchTo).toHaveBeenCalledOnce()
})

test.each([
    { user: 'u1' },
    { user: 'u1', path: 'https://x.example' },
    { user: 'u1', path: '/a/../api/files/1' },
    { path: PAGE },
    { user: 1, path: PAGE },
    { user: 'u1', path: PAGE, server: 'https://unknown.example' },
])('a tap that names no page of a user opens none: %j', data => {
    start().setReady()
    tap(data)
    tell()
    expect(open).not.toHaveBeenCalled()
    expect(switchTo).not.toHaveBeenCalled()
    expect(pending).toEqual([])
})

test('only the last of two taps opens its page', () => {
    tap({ user: 'u1', path: '/a/settings' })
    tap({ user: 'u1', path: PAGE })
    start().setReady()
    expect(open.mock.calls).toEqual([[PAGE]])
    expect(pending).toEqual([])
})
