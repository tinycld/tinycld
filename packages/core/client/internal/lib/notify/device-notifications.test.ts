// The phone and its notifications of the system, with two real servers. Only the native module is a fake.
import { type Auth, createAuth, memoryStorage } from '@ferrobase/client/auth'
import { useLeavingServers } from '@tinycld/core/client/internal/lib/leaving-servers'
import { createDeviceNotifications } from '@tinycld/core/client/internal/lib/notify/device-notifications'
import type { DeviceNotificationsApi } from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { savedDevice } from '@tinycld/core/client/internal/lib/notify/saved-device'
import {
    connectToServer,
    openLinkServer,
    switchToServer,
} from '@tinycld/core/client/internal/lib/server-handoff'
import { sessionFetch } from '@tinycld/core/client/internal/lib/session-fetch'
import { tokenStorage } from '@tinycld/core/client/internal/lib/token-storage'
import { removeSavedServer } from '@tinycld/core/client/internal/lib/use-saved-servers'
import { currentDb } from '@tinycld/core/client/lib/data'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { readServers, setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, forgetServer, signOutOf } from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest'

// The files of the phone: a test of this project takes those of the web
vi.mock(
    '@tinycld/core/client/internal/lib/session-fetch',
    () => import('@tinycld/core/client/internal/lib/session-fetch.native')
)

const EMAIL = 'user@tinycld.org'
const OTHER = 'collaborator@tinycld.org'
const PASSWORD = 'TestUser1234!'
const PAGE = '/a/settings/about'
const LATER = () => new Date(Date.now() + 60 * 60 * 1000)

const tokenOf = (digit: string) => digit.repeat(64)

type Shown = Parameters<DeviceNotificationsApi['schedule']>[0]

/** What the phone keeps. */
const phone = {
    isGranted: true,
    token: '',
    readToken: undefined as (() => Promise<string>) | undefined,
    tellToken: undefined as ((token: { type: 'ios'; data: string }) => void) | undefined,
    planned: new Map<string, Shown>(),
    /** On the lock screen. */
    shown: new Map<string, Shown>(),
    channels: [] as string[],
    /** The phone does not take these away. */
    stuck: new Set<string>(),
    /** The phone takes a planned notification only after it. */
    whenTaken: Promise.resolve(),
    handler: undefined as Parameters<DeviceNotificationsApi['setHandler']>[0] | undefined,
}

const permissions = () => ({
    status: phone.isGranted ? ('granted' as const) : ('denied' as const),
    granted: phone.isGranted,
    canAskAgain: false,
})
const contentOf = ({ content }: Pick<Shown, 'content'>) => ({
    title: content.title ?? null,
    subtitle: null,
    body: content.body ?? null,
    data: content.data ?? {},
    sound: true,
    badge: null,
    categoryIdentifier: null,
})
const trigger = { type: 'unknown' as const }

/** Stands in for `One.Notifications`. */
const api: DeviceNotificationsApi = {
    getPermissions: async () => permissions(),
    requestPermissions: async () => permissions(),
    setChannel: async id => {
        phone.channels.push(id)
        return null
    },
    // iOS tells the token in the event too, each time that the app asks for it
    getDevicePushToken: async () => {
        const token = {
            type: 'ios' as const,
            data: phone.readToken ? await phone.readToken() : phone.token,
        }
        phone.tellToken?.(token)
        return token
    },
    addPushTokenListener: listener => {
        phone.tellToken = listener
        return { remove: () => {} }
    },
    addResponseReceivedListener: () => ({ remove: () => {} }),
    getPendingResponses: () => [],
    acknowledgeResponse: () => {},
    setHandler: handler => {
        phone.handler = handler
    },
    schedule: async request => {
        await phone.whenTaken
        const id = request.identifier ?? 'none'
        const place = request.trigger === null ? phone.shown : phone.planned
        place.set(id, request)
        return id
    },
    cancelScheduled: async id => {
        if (phone.stuck.has(id)) throw new Error('stuck')
        phone.planned.delete(id)
    },
    getAllScheduled: async () =>
        [...phone.planned].map(([identifier, request]) => ({
            identifier,
            content: contentOf(request),
            trigger,
        })),
    getPresented: async () =>
        [...phone.shown].map(([identifier, request]) => ({
            request: { identifier, content: contentOf(request), trigger },
            date: 0,
        })),
    dismiss: async id => void phone.shown.delete(id),
    dismissAll: async () => phone.shown.clear(),
}

// The native file calls it on the phone of this test
vi.mock('@tinycld/core/client/internal/lib/notify/this-phone', () => ({
    leaveServer: (url: string) => device.leaveServer(url),
}))

const noAnswer = (_request: string, _init?: RequestInit): Response | undefined => undefined

const network = {
    /** Each request of the app waits for it, or fails with it. */
    before: async (_request: string): Promise<void> => {},
    /** The answer of the server waits for it. */
    after: async (_request: string): Promise<void> => {},
    /** Takes the place of the server. */
    answer: noAnswer,
    /** What the app sent, and what got an answer. */
    sent: [] as string[],
    answered: [] as string[],
}
const realFetch = globalThis.fetch
const DEVICES = '/api/push/devices'

/** The requests that `isHeld` names wait until the result is called. */
function hold(isHeld: (request: string) => boolean): () => void {
    const held = Promise.withResolvers<void>()
    network.before = async request => {
        if (isHeld(request)) await held.promise
    }
    return held.resolve
}

let servers: TestServer[]
let toFront: () => void
let device: ReturnType<typeof createDeviceNotifications>

beforeAll(async () => {
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        const request = `${init?.method} ${new URL(input).pathname}`
        network.sent.push(request)
        await network.before(request)
        const response = network.answer(request, init) ?? (await realFetch(input, init))
        await network.after(request)
        network.answered.push(request)
        return response
    })
    servers = await Promise.all([startCoreServer(), startCoreServer()])
    phone.token = tokenOf('a')
    device = startApp()
})

const startApp = () =>
    createDeviceNotifications({
        notifications: api,
        platform: 'ios',
        environment: 'sandbox',
        onFront: listener => {
            toFront = listener
        },
    })

afterAll(async () => {
    setActiveServer(null)
    await Promise.all(servers.map(server => server.stop()))
    vi.unstubAllGlobals()
})

beforeEach(async () => {
    network.before = async () => {}
    network.after = async () => {}
    network.answer = noAnswer
    network.sent = []
    network.answered = []
    await Promise.all(readServers().map(({ origin }) => forgetServer(origin)))
    await device.idle()
    await untilPasses(async () => {
        for (const server of servers) {
            for (const email of [EMAIL, OTHER]) {
                const { push } = await readerOf(email, server)
                expect(await push.devices()).toEqual([])
            }
        }
    })
    phone.stuck.clear()
    phone.isGranted = true
    phone.token = tokenOf('a')
    phone.readToken = undefined
    phone.whenTaken = Promise.resolve()
    phone.planned.clear()
    phone.shown.clear()
})

async function signIn(email = EMAIL, server = servers[0]) {
    setActiveServer(server.url)
    const session = currentSession()
    if (session === null) throw new Error('no session')
    await session.signIn(email, PASSWORD)
    const { user } = session.auth
    if (user === null) throw new Error('no user')
    return { auth: session.auth, user }
}

/** Another device of a user. Its requests do not go over the network of the phone. */
const readers = new Map<string, Promise<Auth>>()
function readerOf(email = EMAIL, server = servers[0]): Promise<Auth> {
    const key = `${server.url} ${email}`
    const open = async () => {
        const auth = createAuth({ url: server.url, storage: memoryStorage(), fetch: realFetch })
        await auth.signIn(email, PASSWORD)
        return auth
    }
    const reader = readers.get(key) ?? open()
    readers.set(key, reader)
    return reader
}

/** What the server has for a user. */
async function devicesOf(email = EMAIL, server = servers[0]) {
    const { push } = await readerOf(email, server)
    return () => push.devices()
}
type ReadDevices = Awaited<ReturnType<typeof devicesOf>>
const hasCount = (devices: ReadDevices, count: number) =>
    untilPasses(async () => expect(await devices()).toHaveLength(count))

test('a sign-in registers the phone, and the sign-out removes it first', async () => {
    const devices = await devicesOf()
    const { auth } = await signIn()
    await hasCount(devices, 1)
    expect(await devices()).toMatchObject([
        { platform: 'ios', bundle: 'org.tinycld.app', environment: 'sandbox' },
    ])
    await signOutOf(auth)
    expect(auth.state).toBe('signedOut')
    await hasCount(devices, 0)
})

test('a phone with no permission registers nothing, and one that lost it is removed', async () => {
    const devices = await devicesOf()
    phone.isGranted = false
    await signIn()
    await device.idle()
    expect(await devices()).toEqual([])

    phone.isGranted = true
    toFront()
    await hasCount(devices, 1)
    phone.isGranted = false
    toFront()
    await hasCount(devices, 0)
})

test('a new token takes the place of the old one', async () => {
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    const [before] = await devices()
    phone.token = tokenOf('b')
    phone.tellToken?.({ type: 'ios', data: tokenOf('b') })
    await untilPasses(async () => {
        const now = await devices()
        expect(now).toHaveLength(1)
        expect(now[0].id).not.toBe(before.id)
    })
})

test('the row of an old token goes away later when its removal fails', async () => {
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    network.before = async request => {
        if (request.startsWith(`DELETE ${DEVICES}`)) throw new TypeError('no network')
    }
    phone.token = tokenOf('b')
    phone.tellToken?.({ type: 'ios', data: tokenOf('b') })
    await hasCount(devices, 2)
    await device.idle()
    expect(device.useThisPhone.getState().registration).toBe('registered')
    network.before = async () => {}
    toFront()
    await hasCount(devices, 1)
    await untilPasses(() => expect(savedDevice(servers[0].url)?.old).toEqual([]))
})

test('a sign-out during the registration leaves no phone behind', async () => {
    const devices = await devicesOf()
    let isAsked = false
    const release = hold(request => {
        isAsked ||= request === `POST ${DEVICES}`
        return request === `POST ${DEVICES}`
    })
    const { auth } = await signIn()
    await untilPasses(() => expect(isAsked).toBe(true))
    await signOutOf(auth)
    release()
    await device.idle()
    await hasCount(devices, 0)
})

test('the user is out at once, also when the removal gets no answer', async () => {
    const devices = await devicesOf()
    const { auth, user } = await signIn()
    await hasCount(devices, 1)
    await device.idle()
    const sent: string[] = []
    const held = Promise.withResolvers<void>()
    network.before = async request => {
        sent.push(request)
        if (request.startsWith('DELETE')) await held.promise
    }
    await signOutOf(auth)
    expect(auth.state).toBe('signedOut')
    expect(currentDb()).toBeNull()
    expect(savedDevice(servers[0].url)).toBeUndefined()
    await untilPasses(() => expect(sent.some(one => one.startsWith('DELETE'))).toBe(true))
    expect(sent).not.toContain('POST /api/auth/sign-out')

    // The next user signs in while the removal waits
    const ofOther = await devicesOf(OTHER)
    const { user: other } = await signIn(OTHER)
    expect(other.id).not.toBe(user.id)
    held.resolve()
    await hasCount(ofOther, 1)
    await device.idle()
    expect(sent.filter(one => one === 'POST /api/auth/sign-out')).toHaveLength(1)
    expect(await ofOther()).toHaveLength(1)
    expect(await devices()).toEqual([])
})

test('a sign-out on each device does not wait behind a removal that gets no answer', async () => {
    const other = createAuth({ url: servers[0].url, storage: memoryStorage(), fetch: realFetch })
    await other.signIn(EMAIL, PASSWORD)
    const devices = await devicesOf()
    const { auth } = await signIn()
    await hasCount(devices, 1)
    await device.idle()
    const release = hold(request => request.startsWith('DELETE'))
    // The list still has the sign-out that `beforeEach` made for the user of the test before
    network.sent = []
    // At the same time: after the first one, `Auth` has no refresh token for the second
    const [, { server }] = await Promise.all([signOutOf(auth), auth.signOutAll()])
    // It ends the session of the reader too. A later test must not get that reader, also when this one fails
    readers.delete(`${servers[0].url} ${EMAIL}`)
    expect(await server).toEqual({ serverEnded: true, error: null })
    // The removal still waits. If the other request waited too, the limit of 10 s would let both go
    expect(network.sent).toContain('POST /api/auth/sign-out-all')
    expect(network.sent).not.toContain('POST /api/auth/sign-out')
    release()
    await expect(other.listSessions()).rejects.toMatchObject({ code: 'session_ended' })
    await hasCount(await devicesOf(), 0)
})

test('a removal that comes late does not take the phone from its next user', async () => {
    const [first, second] = [await readerOf(), await readerOf(OTHER)]
    const phoneRow = {
        platform: 'ios',
        token: tokenOf('f'),
        bundle: 'org.tinycld.app',
        environment: 'sandbox',
    } as const
    const { id } = await first.push.registerDevice(phoneRow)
    const { id: next } = await second.push.registerDevice(phoneRow)
    await expect(first.push.removeDevice(id)).rejects.toMatchObject({ code: 'not_found' })
    expect((await second.push.devices()).map(row => row.id)).toEqual([next])
    await second.push.removeDevice(next)
})

test('with no access token the sign-out ends the session, and the phone goes with it', async () => {
    const reader = await readerOf()
    const { url } = servers[0]
    const stores = { storage: memoryStorage(), plainStorage: memoryStorage(), fetch: sessionFetch }
    const before = createAuth({ url, ...stores })
    await before.signIn(EMAIL, PASSWORD)
    const { id } = await before.push.registerDevice({
        platform: 'ios',
        token: tokenOf('e'),
        bundle: 'org.tinycld.app',
        environment: 'sandbox',
    })
    const sessions = (await reader.listSessions()).length
    // A new start of the app, with no answer yet
    const { server } = await createAuth({ url, ...stores }).signOut()
    expect(await server).toEqual({ serverEnded: true, error: null })
    expect(await reader.listSessions()).toHaveLength(sessions - 1)
    // The server removes the phone with the session that registered it
    expect((await reader.push.devices()).map(row => row.id)).not.toContain(id)
})

test('a phone whose session the server ended registers again at the next sign-in', async () => {
    const reader = await readerOf()
    const { auth } = await signIn()
    await untilPasses(() => expect(device.useThisPhone.getState().registration).toBe('registered'))
    for (const { id, current } of await reader.listSessions()) {
        if (!current) await reader.endSession(id)
    }
    await untilPasses(() => expect(auth.state).toBe('signedOut'))
    expect(savedDevice(servers[0].url)).toBeUndefined()
    await signIn()
    await untilPasses(async () => {
        const rows = await reader.push.devices()
        expect(rows.map(({ id }) => id)).toEqual([device.useThisPhone.getState().id])
    })
})

test('a phone that could not register says so, and tries again', async () => {
    const devices = await devicesOf()
    network.before = async request => {
        if (request === `POST ${DEVICES}`) throw new TypeError('no network')
    }
    await signIn()
    await untilPasses(() => expect(registration()).toBe('failed'))
    network.before = async () => {}
    await device.turnOn()
    await untilPasses(() => expect(registration()).toBe('registered'))
    await hasCount(devices, 1)
})

test('a phone with no token says that it is not registered', async () => {
    phone.readToken = () => Promise.reject(new Error('no push service'))
    await signIn()
    await untilPasses(() => expect(device.useThisPhone.getState().registration).toBe('failed'))
})

test('a phone that the user removed in a browser says so, and comes back with a new try', async () => {
    const { push } = await readerOf()
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    const { id } = device.useThisPhone.getState()
    if (id === null) throw new Error('not registered')
    device.noteRows(id, [id])
    expect(device.useThisPhone.getState().registration).toBe('registered')
    await push.removeDevice(id)
    device.noteRows(id, [])
    expect(device.useThisPhone.getState()).toEqual({ id: null, registration: 'failed' })
    await device.turnOn()
    await hasCount(devices, 1)
})

test('a start with no network does not say that the phone lost its place', async () => {
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    phone.readToken = () => Promise.reject(new Error('no network'))
    toFront()
    await device.idle()
    expect(device.useThisPhone.getState().registration).toBe('registered')
})

const registration = () => device.useThisPhone.getState().registration

test('a phone that the server refuses says so, and one that lost its network does not', async () => {
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    network.before = async request => {
        if (request === `POST ${DEVICES}`) throw new TypeError('no network')
    }
    await device.turnOn()
    await device.idle()
    expect(registration()).toBe('registered')

    network.before = async () => {}
    network.answer = request =>
        request === `POST ${DEVICES}`
            ? Response.json({ error: { code: 'storage', message: 'full' } }, { status: 500 })
            : undefined
    await device.turnOn()
    await device.idle()
    expect(registration()).toBe('failed')
})

test('a new token that could not register says so', async () => {
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    network.before = async request => {
        if (request === `POST ${DEVICES}`) throw new TypeError('no network')
    }
    // The server knows only the old token, which gets no push any more
    phone.token = tokenOf('b')
    toFront()
    await untilPasses(() => expect(registration()).toBe('failed'))
    network.before = async () => {}
    toFront()
    await untilPasses(() => expect(registration()).toBe('registered'))
    await hasCount(devices, 1)
})

test('a phone whose push service never answers says after 20 s that it is not registered', async () => {
    phone.isGranted = false
    await signIn()
    await device.idle()
    phone.isGranted = true
    phone.readToken = () => new Promise(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
        toFront()
        await vi.advanceTimersByTimeAsync(19_999)
        expect(registration()).toBe('waiting')
        await vi.advanceTimersByTimeAsync(1)
        expect(registration()).toBe('failed')
    } finally {
        vi.useRealTimers()
    }
})

test('an old row stays in the list when the user removed the phone in a browser', async () => {
    const { push } = await readerOf()
    const devices = await devicesOf()
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    network.before = async request => {
        if (request.startsWith(`DELETE ${DEVICES}`)) throw new TypeError('no network')
    }
    phone.token = tokenOf('b')
    toFront()
    await hasCount(devices, 2)
    await device.idle()
    const { id } = device.useThisPhone.getState()
    if (id === null) throw new Error('not registered')
    await push.removeDevice(id)
    device.noteRows(id, [])
    expect(registration()).toBe('failed')

    network.before = async () => {}
    toFront()
    await untilPasses(async () => {
        const rows = (await devices()).map(row => row.id)
        expect(rows).toEqual([device.useThisPhone.getState().id])
    })
})

const isInList = (url: string) => readServers().some(({ origin }) => origin === url)

/** The phone is on the first server, and the second one is on the screen. */
async function signInOnBoth(email = EMAIL) {
    const devices = await devicesOf(email)
    const { auth } = await signIn(email)
    await hasCount(devices, 1)
    await device.idle()
    const bearer = `Bearer ${await auth.accessToken()}`
    await signIn(email, servers[1])
    await device.idle()
    network.sent = []
    return { devices, bearer, url: servers[0].url }
}

/**
 * The server refuses `bearer` for a removal until the app asks for a new token. The new one can have the same text: a
 * server signs the same token two times in one second.
 */
const expired =
    (bearer: string): typeof noAnswer =>
    (request, init) =>
        request.startsWith('DELETE') &&
        !network.sent.includes('POST /api/auth/refresh') &&
        new Headers(init?.headers).get('authorization') === bearer
            ? Response.json({ error: { code: 'token_expired', message: 'old' } }, { status: 401 })
            : undefined

test('a removed server loses the phone when the app has only an expired token for it', async () => {
    const { devices, bearer, url } = await signInOnBoth()
    const reader = await readerOf()
    const sessions = (await reader.listSessions()).length
    network.answer = expired(bearer)
    network.sent = []
    await removeSavedServer(url)
    expect(isInList(url)).toBe(false)
    expect(await devices()).toEqual([])
    // The server removes the phone with the session too, so this proves that the app asked, with a new token
    expect(network.sent.slice(0, 2)).toEqual([
        'POST /api/auth/refresh',
        expect.stringMatching(/^DELETE \/api\/push\/devices\//),
    ])
    await untilPasses(async () => expect(await reader.listSessions()).toHaveLength(sessions - 1))
})

test('a removed server that does not answer leaves the list after 10 s, and no token stays', async () => {
    const { devices, url } = await signInOnBoth()
    const writes = vi.spyOn(tokenStorage, 'set')
    const release = hold(() => true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
        const removed = removeSavedServer(url)
        await vi.advanceTimersByTimeAsync(9_999)
        expect(useLeavingServers.getState().origins).toEqual([url])
        expect(isInList(url)).toBe(true)
        await vi.advanceTimersByTimeAsync(1)
        await removed
        // The request of the sign-out also tries the removal, for 10 s
        await vi.advanceTimersByTimeAsync(10_000)
    } finally {
        vi.useRealTimers()
    }
    expect(isInList(url)).toBe(false)
    expect(useLeavingServers.getState().origins).toEqual([])

    // The answers come now. A token that the app keeps would be of a server that no list shows
    release()
    await untilPasses(() => {
        expect(network.answered).toContain('POST /api/auth/refresh')
        expect(network.answered).toContain('POST /api/auth/sign-out')
    })
    for (const [key] of writes.mock.calls) expect(await tokenStorage.get(key)).toBeNull()
    expect(writes).toHaveBeenCalled()
    writes.mockRestore()

    // The sign-out ends the session, and the server removes the device with it
    await untilPasses(async () => expect(await devices()).toEqual([]))
})

test('a server that gave no answer at its removal gets the phone again after the next sign-in', async () => {
    const { devices, url } = await signInOnBoth()
    const release = hold(request => request === 'POST /api/auth/refresh')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
        const removed = removeSavedServer(url)
        await vi.advanceTimersByTimeAsync(10_000)
        await removed
    } finally {
        vi.useRealTimers()
    }
    // The renewal still waits. It must not keep the other changes of this server waiting
    await signIn()
    await untilPasses(() => expect(registration()).toBe('registered'))
    await hasCount(devices, 1)
    release()
})

test('a registration that is on its way when the server is removed leaves no phone behind', async () => {
    const devices = await devicesOf()
    const answer = Promise.withResolvers<void>()
    network.after = async request => {
        if (request === `POST ${DEVICES}`) await answer.promise
    }
    const { auth } = await signIn()
    // The server has the phone, and the app does not have the answer
    await hasCount(devices, 1)
    const bearer = `Bearer ${await auth.accessToken()}`
    // The one answer stays held, and the other server gets its own
    network.after = async () => {}
    await signIn(EMAIL, servers[1])
    network.sent = []
    // The request of the sign-out cannot remove the phone: its token is too old
    network.answer = expired(bearer)
    const removed = removeSavedServer(servers[0].url)
    // The answer comes while the removal is in work, or after the sign-out of a removal that did not wait for it
    await Promise.race([removed, new Promise(done => setTimeout(done, 500))])
    answer.resolve()
    await removed
    await device.idle()
    expect(await devices()).toEqual([])
    // The server removes the phone with the session too, so this proves that the app asked for it
    expect(network.sent.some(line => line.startsWith(`DELETE ${DEVICES}`))).toBe(true)
})

test('a removed server whose session is over leaves the list', async () => {
    const { devices, url } = await signInOnBoth()
    const reader = await readerOf()
    for (const { id, current } of await reader.listSessions()) {
        if (!current) await reader.endSession(id)
    }
    await removeSavedServer(url)
    expect(isInList(url)).toBe(false)
    // The server removed the device when the session ended
    expect(await devices()).toEqual([])
})

test('a removed server where the phone is not registered gets only the renewal of the sign-out', async () => {
    phone.isGranted = false
    await signIn()
    await signIn(EMAIL, servers[1])
    await device.idle()
    network.sent = []
    await removeSavedServer(servers[0].url)
    expect(isInList(servers[0].url)).toBe(false)
    expect(network.sent.filter(line => line === 'POST /api/auth/refresh')).toHaveLength(1)
})

test('the channel of Android is there before any question', () => {
    expect(phone.channels[0]).toBe('default')
})

test('a token that comes after the sign-out registers nothing', async () => {
    const devices = await devicesOf()
    const token = Promise.withResolvers<string>()
    phone.readToken = () => token.promise
    const { auth } = await signIn()
    await signOutOf(auth)
    token.resolve(tokenOf('c'))
    await device.idle()
    expect(await devices()).toEqual([])
})

test('the next user of the phone takes it over', async () => {
    const devices = await devicesOf()
    const ofOther = await devicesOf(OTHER)
    await signIn()
    await hasCount(devices, 1)
    await signIn(OTHER)
    await hasCount(ofOther, 1)
    expect(await devices()).toEqual([])
})

test('each server has the phone, and a removed server that is not on the screen loses it', async () => {
    const atFirst = await devicesOf()
    const atSecond = await devicesOf(EMAIL, servers[1])
    await signIn()
    await hasCount(atFirst, 1)
    await signIn(EMAIL, servers[1])
    await hasCount(atSecond, 1)
    expect(await atFirst()).toHaveLength(1)
    await forgetServer(servers[0].url)
    await hasCount(atFirst, 0)
    expect(await atSecond()).toHaveLength(1)
})

test('a phone that its user removed stays away until the user wants it, or signs in again', async () => {
    const devices = await devicesOf()
    const { auth } = await signIn()
    await hasCount(devices, 1)
    const [{ id }] = await devices()
    await untilPasses(() => expect(device.useThisPhone.getState().id).toBe(id))
    await device.removeDevice(auth, id)
    expect(device.useThisPhone.getState()).toEqual({ id: null, registration: 'removed' })
    toFront()
    await device.idle()
    expect(await devices()).toEqual([])

    expect(await device.turnOn()).toBe(true)
    await hasCount(devices, 1)
    // The server has the phone before the app has the answer
    await device.idle()
    expect(device.useThisPhone.getState().registration).toBe('registered')

    await device.removeDevice(auth, (await devices())[0].id)
    await signOutOf(auth)
    await signIn()
    await hasCount(devices, 1)
})

test('a sign-out takes the planned and the shown notifications of its user away, and no others', async () => {
    const reminder = { title: 'Dentist', path: PAGE, triggerAt: LATER(), identifier: 'r1' }
    const { user } = await signIn()
    expect(await device.local.schedule(reminder)).toBe('r1')
    await device.local.show({ title: 'Now', path: PAGE })
    const { auth } = await signIn(EMAIL, servers[1])
    await device.local.schedule(reminder)
    // One identifier on two servers makes two notifications
    expect(phone.planned.size).toBe(2)
    const data = [...phone.planned.values()].map(({ content }) => content.data)
    expect(data[0]).toEqual({ path: PAGE, user: user.id, server: servers[0].url })

    await signOutOf(auth)
    await untilPasses(() => expect(phone.planned.size).toBe(1))
    expect([...phone.planned.values()][0].content.data).toMatchObject({ server: servers[0].url })
    expect(phone.shown.size).toBe(1)

    // A push of Android has no data that the app can read, so the last sign-out empties the lock screen
    phone.shown.set('push', { content: { title: 'Secret' }, trigger: null })
    await forgetServer(servers[0].url)
    await untilPasses(() => expect(phone.planned.size + phone.shown.size).toBe(0))
})

test('a notification that the phone does not take away does not keep the others', async () => {
    const { auth } = await signIn()
    for (const identifier of ['r1', 'r2', 'r3']) {
        await device.local.schedule({ title: identifier, identifier, triggerAt: LATER() })
    }
    await device.local.show({ title: 'Now' })
    const [first] = phone.planned.keys()
    phone.stuck.add(first)
    await signOutOf(auth)
    await untilPasses(() => expect([...phone.planned.keys()]).toEqual([first]))
    await untilPasses(() => expect(phone.shown.size).toBe(0))
})

test('a reminder is planned again under its name, and goes away with it', async () => {
    await signIn()
    const plan = (title: string, identifier: string) =>
        device.local.schedule({ title, identifier, triggerAt: LATER() })
    await plan('First', 'r1')
    await plan('Second', 'r1')
    await plan('Third', 'r2')
    const titles = () => [...phone.planned.values()].map(({ content }) => content.title)
    expect(titles()).toEqual(['Second', 'Third'])
    await device.local.cancel('r1')
    expect(titles()).toEqual(['Third'])
    await device.local.cancelAll()
    expect(titles()).toEqual([])
})

test('nothing is planned with no user or no permission, and a past time shows at once', async () => {
    const reminder = { title: 'Dentist', triggerAt: LATER(), identifier: 'r1' }
    expect(await device.local.schedule(reminder)).toBeNull()
    await signIn()
    phone.isGranted = false
    expect(await device.local.schedule(reminder)).toBeNull()
    expect(phone.planned.size).toBe(0)
    phone.isGranted = true
    await device.local.schedule({ ...reminder, triggerAt: new Date(0) })
    expect(phone.shown.size).toBe(1)
})

test('a sign-out while a reminder is planned leaves none', async () => {
    const { auth } = await signIn()
    const taken = Promise.withResolvers<void>()
    phone.whenTaken = taken.promise
    const planned = device.local.schedule({ title: 'Dentist', triggerAt: LATER() })
    await signOutOf(auth)
    taken.resolve()
    await planned
    expect(phone.planned.size).toBe(0)
})

test('an open app shows only what is for a user who is signed in', async () => {
    const { auth, user } = await signIn()
    const isShown = async (data: Record<string, unknown>) => {
        const content = contentOf({ content: { title: 'T', data } })
        const request = { identifier: 'p1', content, trigger: { type: 'push' as const } }
        const behavior = await phone.handler?.handleNotification({ request, date: 0 })
        return behavior?.shouldShowBanner
    }
    expect(await isShown({ user: user.id })).toBe(true)
    expect(await isShown({ user: 'another' })).toBe(false)
    await signOutOf(auth)
    expect(await isShown({ user: user.id })).toBe(false)
    expect(currentDb()).toBeNull()
})

/** A removal of the first server that is in work: the request that removes the phone waits. */
async function removalInWork() {
    // Another user than most tests: a server refuses too many sign-ins of one user in a short time
    const both = await signInOnBoth(OTHER)
    const release = hold(request => request.startsWith(`DELETE ${DEVICES}`))
    const removed = removeSavedServer(both.url)
    await untilPasses(() =>
        expect(network.sent.some(one => one.startsWith(`DELETE ${DEVICES}`))).toBe(true)
    )
    return { ...both, release, removed }
}

test('a server that goes out of the list is not a way to it', async () => {
    const { url, release, removed } = await removalInWork()
    expect(switchToServer(url)).toBe(false)
    expect(getResolvedAddress()).toBe(servers[1].url)
    release()
    await removed
    expect(switchToServer(url)).toBe(true)
    expect(getResolvedAddress()).toBe(url)
})

test.each([
    ['a typed address', (url: string) => connectToServer(url)],
    ['an app link', (url: string) => openLinkServer(url, () => true)],
])('%s of a server that is leaving goes there after the removal', async (_name, go) => {
    const { url, release, removed } = await removalInWork()
    const gone = go(url)
    release()
    await Promise.all([removed, gone])
    expect(getResolvedAddress()).toBe(url)
    expect(isInList(url)).toBe(true)
})

test('no registration starts for a server that goes out of the list', async () => {
    const { devices, url, release, removed } = await removalInWork()
    // As a press on a notification of this server does
    setActiveServer(url)
    // A new token would make a new row, which nothing removes after the sign-out
    phone.token = tokenOf('b')
    phone.tellToken?.({ type: 'ios', data: tokenOf('b') })
    release()
    await removed
    await device.idle()
    expect(network.sent).not.toContain(`POST ${DEVICES}`)
    expect(await devices()).toEqual([])
})

// The last ones: each starts the app again, and the apps of before stay open beside it
test('a phone that its user removed stays away after a new start of the app', async () => {
    const devices = await devicesOf()
    const { auth, user } = await signIn()
    await hasCount(devices, 1)
    await device.idle()
    await device.removeDevice(auth, (await devices())[0].id)
    device = startApp()
    await device.idle()
    expect(device.useThisPhone.getState().registration).toBe('removed')
    expect(await devices()).toEqual([])
    expect(savedDevice(servers[0].url)).toEqual({ user: user.id, id: null, isRemoved: true })
    await signOutOf(auth)
    await signIn()
    await hasCount(devices, 1)
    await device.idle()
    // With two apps open, the sign-out of the next test cannot remove the phone
    const [{ id }] = await devices()
    await (await readerOf()).push.removeDevice(id)
})

test('a start of the app after the removal of the phone, and before that of the server, registers again', async () => {
    const { devices, url } = await signInOnBoth(OTHER)
    const answer = Promise.withResolvers<void>()
    // The server removed the phone, and the app does not have the answer: its row is still saved
    network.after = async request => {
        if (request.startsWith(`DELETE ${DEVICES}`)) await answer.promise
    }
    const removed = removeSavedServer(url)
    await hasCount(devices, 0)
    // The old removal waits for this answer to the end of the test, as after a stop of the process
    network.after = async () => {}
    device = startApp()
    setActiveServer(url)
    await untilPasses(() => expect(registration()).toBe('registered'))
    await hasCount(devices, 1)
    await device.idle()
    const [{ id }] = await devices()
    expect(savedDevice(url)?.id).toBe(id)
    answer.resolve()
    await removed
    await device.idle()
    // With two apps open, the sign-out of the next test cannot remove the phone from any server
    for (const server of servers) {
        const reader = await readerOf(OTHER, server)
        for (const row of await reader.push.devices()) await reader.push.removeDevice(row.id)
    }
})

test('a start of the app during the removal of a server leaves the phone registered', async () => {
    const { devices, url } = await signInOnBoth()
    const release = hold(request => request.startsWith(`DELETE ${DEVICES}`))
    const removed = removeSavedServer(url)
    await untilPasses(() =>
        expect(network.sent.some(one => one.startsWith(`DELETE ${DEVICES}`))).toBe(true)
    )
    // The new app has only what the phone saved
    device = startApp()
    setActiveServer(url)
    await device.idle()
    expect(registration()).toBe('registered')
    expect(await devices()).toHaveLength(1)
    release()
    await removed
})
