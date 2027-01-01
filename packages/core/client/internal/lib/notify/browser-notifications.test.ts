// The local notifications of the web, with a real server. Only the notification of the browser is a fake.
import {
    cancelAllTimers,
    cancelTimer,
    showInBrowser,
    startTimer,
} from '@tinycld/core/client/internal/lib/notify/browser-notifications'
import { currentDb, reopenStaleDb } from '@tinycld/core/client/lib/data'
import { setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, signOutOf } from '@tinycld/core/client/lib/session'
import { startCoreServer, type TestServer } from '@tinycld/core/server/internal/test-server'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest'

vi.mock('ferrobase:packages/schemas', async () => {
    const { default: core } = await import('@tinycld/core/schema')
    return { schemas: { core } }
})

let shown: FakeNotification[] = []

class FakeNotification {
    static permission = 'granted'
    isClosed = false
    onclick: (() => void) | null = null
    constructor(
        readonly title: string,
        readonly options: NotificationOptions = {}
    ) {
        shown.push(this)
    }
    close() {
        this.isClosed = true
    }
}

let server: TestServer
const titles = () => shown.map(({ title }) => title)
const inMs = (ms: number) => new Date(Date.now() + ms)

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
const signIn = async (email: string) => {
    const session = currentSession()
    if (session === null) throw new Error('no session')
    await session.auth.signIn(email, 'TestUser1234!')
}

beforeEach(async () => {
    cancelAllTimers()
    shown = []
    FakeNotification.permission = 'granted'
    await signIn('user@tinycld.org')
})
afterEach(() => {
    vi.useRealTimers()
})

const signOut = async () => {
    const session = currentSession()
    if (session !== null) await signOutOf(session.auth)
}

/** The planned times are in a clock of the test, which also goes on with the real one for the server. */
const fakeClock = () => vi.useFakeTimers({ shouldAdvanceTime: true })
const HOUR = 60 * 60 * 1000

test('the second plan with an identifier takes the place of the first, and a cancel ends it', () => {
    fakeClock()
    startTimer({ title: 'First', identifier: 'r1', triggerAt: inMs(HOUR) })
    startTimer({ title: 'Second', identifier: 'r1', triggerAt: inMs(HOUR) })
    startTimer({ title: 'Third', identifier: 'r2', triggerAt: inMs(HOUR) })
    cancelTimer('r2')
    vi.advanceTimersByTime(2 * HOUR)
    expect(titles()).toEqual(['Second'])
})

// The browser shows one notification for one tag, so two tabs with the same plan show one
test('the identifier of a plan is in the tag, with the server and the user', () => {
    const db = currentDb()
    if (db === null) throw new Error('no connection')
    startTimer({ title: 'Planned', identifier: 'r1', triggerAt: inMs(0) })
    startTimer({ title: 'No name', triggerAt: inMs(0) })
    showInBrowser({ title: 'Now' })
    expect(shown.map(({ options }) => options.tag)).toEqual([
        `${db.url} ${db.userId} r1`,
        undefined,
        undefined,
    ])
})

test('a time in some weeks waits, and does not ask again without an end', () => {
    fakeClock()
    const timer = vi.spyOn(globalThis, 'setTimeout')
    startTimer({ title: 'Later', triggerAt: inMs(2 ** 32) })
    vi.advanceTimersByTime(HOUR)
    const waits = timer.mock.calls.map(([, ms]) => ms ?? 0)
    timer.mockRestore()
    expect(waits).toEqual([2 ** 31 - 1])
    expect(titles()).toEqual([])
})

test('a sign-out closes what shows and cancels what is planned', async () => {
    fakeClock()
    showInBrowser({ title: 'Now' })
    startTimer({ title: 'Planned', triggerAt: inMs(HOUR) })
    await signOut()
    expect(shown.map(({ isClosed }) => isClosed)).toEqual([true])
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(titles()).toEqual(['Now'])
    expect(startTimer({ title: 'Nobody', triggerAt: inMs(0) })).toBeNull()
})

test('another user gets nothing that was planned', async () => {
    fakeClock()
    startTimer({ title: 'Planned', triggerAt: inMs(HOUR) })
    await signIn('collaborator@tinycld.org')
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(titles()).toEqual([])
})

// As after a close 4005: the same user gets a new `Db`
test('a connection that opens again keeps what shows and what is planned', async () => {
    fakeClock()
    showInBrowser({ title: 'Now' })
    startTimer({ title: 'Planned', triggerAt: inMs(HOUR) })
    const refused = currentDb()
    if (refused === null) throw new Error('no connection')
    vi.spyOn(refused.connection, 'status').mockReturnValue('stale')
    reopenStaleDb()
    await vi.waitFor(() => expect(currentDb()).not.toBe(refused), { timeout: 5_000 })
    await vi.advanceTimersByTimeAsync(2 * HOUR)
    expect(shown.map(({ title, isClosed }) => [title, isClosed])).toEqual([
        ['Now', false],
        ['Planned', false],
    ])
})

test('with no permission nothing shows', () => {
    FakeNotification.permission = 'default'
    showInBrowser({ title: 'Now' })
    expect(startTimer({ title: 'Planned', triggerAt: inMs(0) })).toBeNull()
    expect(titles()).toEqual([])
})
