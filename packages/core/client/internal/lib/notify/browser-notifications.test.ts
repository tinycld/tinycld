// The local notifications of the web, with a real server. Only the notification of the browser is a fake.
import {
    cancelAllTimers,
    cancelTimer,
    showInBrowser,
    startTimer,
} from '@tinycld/core/client/internal/lib/notify/browser-notifications'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

let shown: FakeNotification[] = []

class FakeNotification {
    static permission = 'granted'
    isClosed = false
    onclick: (() => void) | null = null
    constructor(readonly title: string) {
        shown.push(this)
    }
    close() {
        this.isClosed = true
    }
}

let server: TestServer
const titles = () => shown.map(({ title }) => title)
const inMs = (ms: number) => new Date(Date.now() + ms)
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

beforeAll(async () => {
    vi.stubGlobal('Notification', FakeNotification)
    server = await startCoreServer()
    setActiveServer(server.url)
})
afterAll(async () => {
    setActiveServer(null)
    await server.stop()
    vi.unstubAllGlobals()
})
beforeEach(async () => {
    cancelAllTimers()
    shown = []
    FakeNotification.permission = 'granted'
    const session = currentSession()
    if (session === null) throw new Error('no session')
    await session.signIn('user@tinycld.org', 'TestUser1234!')
})

const signOut = async () => {
    const session = currentSession()
    if (session !== null) await signOutOf(session.auth)
}

test('the second plan with an identifier takes the place of the first, and a cancel ends it', async () => {
    startTimer({ title: 'First', identifier: 'r1', triggerAt: inMs(50) })
    startTimer({ title: 'Second', identifier: 'r1', triggerAt: inMs(50) })
    startTimer({ title: 'Third', identifier: 'r2', triggerAt: inMs(50) })
    cancelTimer('r2')
    await vi.waitFor(() => expect(titles()).toEqual(['Second']))
    await wait(100)
    expect(titles()).toEqual(['Second'])
})

test('a time in some weeks waits, and does not ask again without an end', async () => {
    const timer = vi.spyOn(globalThis, 'setTimeout')
    startTimer({ title: 'Later', triggerAt: inMs(2 ** 32) })
    await wait(50)
    const waits = timer.mock.calls.map(([, ms]) => ms ?? 0)
    timer.mockRestore()
    expect(Math.max(...waits)).toBe(2 ** 31 - 1)
    expect(titles()).toEqual([])
})

test('a sign-out closes what shows and cancels what is planned', async () => {
    showInBrowser({ title: 'Now' })
    startTimer({ title: 'Planned', triggerAt: inMs(500) })
    await signOut()
    expect(shown.map(({ isClosed }) => isClosed)).toEqual([true])
    await wait(700)
    expect(titles()).toEqual(['Now'])
    expect(startTimer({ title: 'Nobody', triggerAt: inMs(0) })).toBeNull()
})

test('with no permission nothing shows', () => {
    FakeNotification.permission = 'default'
    showInBrowser({ title: 'Now' })
    expect(startTimer({ title: 'Planned', triggerAt: inMs(0) })).toBeNull()
    expect(titles()).toEqual([])
})
