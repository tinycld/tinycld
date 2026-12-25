// The phone and its notifications of the system, with two real servers. Only the native module is a fake.
import { createAuth, memoryStorage } from '@ferrobase/client/auth'
import { createDeviceNotifications } from '@tinycld/core/client/internal/lib/notify/device-notifications'
import type { DeviceNotificationsApi } from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { saveDevice } from '@tinycld/core/client/internal/lib/notify/saved-device'
import { onBeforeSignOut, runSignOutSteps } from '@tinycld/core/client/internal/lib/sign-out-steps'
import { currentDb } from '@tinycld/core/client/lib/data'
import { readServers, setActiveServer } from '@tinycld/core/client/lib/servers'
import { currentSession, forgetServer, signOutOf } from '@tinycld/core/client/lib/session'
import {
    startCoreServer,
    type TestServer,
    untilPasses,
} from '@tinycld/core/server/internal/test-server'
import { afterAll, beforeAll, beforeEach, expect, onTestFinished, test } from 'vitest'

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
    setChannel: async () => null,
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
    cancelScheduled: async id => void phone.planned.delete(id),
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

let servers: TestServer[]
let toFront: () => void
let device: ReturnType<typeof createDeviceNotifications>

beforeAll(async () => {
    servers = await Promise.all([startCoreServer(), startCoreServer()])
    phone.token = tokenOf('a')
    device = createDeviceNotifications({
        notifications: api,
        platform: 'ios',
        environment: 'sandbox',
        onFront: listener => {
            toFront = listener
        },
    })
})

afterAll(async () => {
    setActiveServer(null)
    await Promise.all(servers.map(server => server.stop()))
})

beforeEach(async () => {
    await Promise.all(readServers().map(({ origin }) => forgetServer(origin)))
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

/** What the server has for a user, seen from another device of that user. */
async function devicesOf(email = EMAIL, server = servers[0]) {
    const auth = createAuth({ url: server.url, storage: memoryStorage() })
    await auth.signIn(email, PASSWORD)
    onTestFinished(async () => {
        await (await auth.signOut()).server
    })
    return () => auth.push.devices()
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
    expect(await devices()).toEqual([])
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

test('a sign-out during the registration leaves no phone behind', async () => {
    const devices = await devicesOf()
    const { auth } = await signIn()
    // The request of the registration can be on its way now
    await signOutOf(auth)
    await device.idle()
    expect(await devices()).toEqual([])
})

test('the phone does not register again while the sign-out waits for another step', async () => {
    const devices = await devicesOf()
    const { auth } = await signIn()
    await hasCount(devices, 1)
    const other = Promise.withResolvers<void>()
    onTestFinished(onBeforeSignOut(() => other.promise))
    const signedOut = signOutOf(auth)
    await hasCount(devices, 0)
    phone.tellToken?.({ type: 'ios', data: tokenOf('d') })
    await device.idle()
    expect(await devices()).toEqual([])
    other.resolve()
    await signedOut
})

test('a user who signs in while the sign-out waits stays signed in, and has the phone', async () => {
    const devices = await devicesOf()
    const ofOther = await devicesOf(OTHER)
    const { auth } = await signIn()
    await hasCount(devices, 1)
    const other = Promise.withResolvers<void>()
    onTestFinished(onBeforeSignOut(() => other.promise))
    const signedOut = signOutOf(auth)
    await auth.signIn(OTHER, PASSWORD)
    other.resolve()
    await signedOut
    expect(auth.state).toBe('signedIn')
    await hasCount(ofOther, 1)
    expect(await devices()).toEqual([])
})

test('after a new start of the app, a server that did not answer yet still loses the phone', async () => {
    const devices = await devicesOf()
    const stores = { storage: memoryStorage(), plainStorage: memoryStorage() }
    const { url } = servers[0]
    const before = createAuth({ url, ...stores })
    await before.signIn(EMAIL, PASSWORD)
    const { user } = before
    if (user === null) throw new Error('no user')
    const { id } = await before.push.registerDevice({
        platform: 'ios',
        token: tokenOf('e'),
        bundle: 'org.tinycld.app',
        environment: 'sandbox',
    })
    saveDevice(url, { user: user.id, id })
    const auth = createAuth({ url, ...stores })
    expect(auth.state).toBe('unknown')
    await runSignOutSteps(auth, url)
    expect(await devices()).toEqual([])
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
    expect(await atFirst()).toEqual([])
    expect(await atSecond()).toHaveLength(1)
})

test('a phone that its user removed stays away until the user wants it, or signs in again', async () => {
    const devices = await devicesOf()
    const { auth } = await signIn()
    await hasCount(devices, 1)
    const [{ id }] = await devices()
    await untilPasses(() => expect(device.useThisPhone.getState().id).toBe(id))
    await device.removeDevice(auth, id)
    expect(device.useThisPhone.getState()).toMatchObject({ id: null, isRemoved: true })
    toFront()
    await device.idle()
    expect(await devices()).toEqual([])

    expect(await device.turnOn()).toBe(true)
    await hasCount(devices, 1)
    expect(device.useThisPhone.getState().isRemoved).toBe(false)

    await device.idle()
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
