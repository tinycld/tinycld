// The phone of the user: its registration for pushes, and the notifications that it shows. The native module comes in as
// an argument, so the tests run it with real servers.
import { FerrobaseError } from '@ferrobase/client'
import type { Auth } from '@ferrobase/client/auth'
import {
    CHANNEL,
    type DeviceNotificationsApi,
} from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { createDevicePermission } from '@tinycld/core/client/internal/lib/notify/device-permission'
import { createLocalNotifications } from '@tinycld/core/client/internal/lib/notify/local-notifications'
import type { Registration } from '@tinycld/core/client/internal/lib/notify/phone-step'
import { removeRow } from '@tinycld/core/client/internal/lib/notify/remove-device'
import {
    dropRow,
    forgetDevice,
    rowsOf,
    saveDevice,
    savedDevice,
} from '@tinycld/core/client/internal/lib/notify/saved-device'
import { isSignedInHere } from '@tinycld/core/client/internal/lib/notify/signed-in-users'
import { currentDb, type Db, subscribeDb } from '@tinycld/core/client/lib/data'
import { isUnreached } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { subscribeUsers } from '@tinycld/core/client/lib/session'
import { create } from '@tinycld/core/client/lib/store'

/** The iOS server takes no other name (`push.apns.topic`), and `vite.config.ts` gives it to the binary. */
const BUNDLE = 'org.tinycld.app'

interface DeviceOptions {
    notifications: DeviceNotificationsApi
    platform: 'ios' | 'android'
    /** The push service of Apple that knows this binary. */
    environment: 'sandbox' | 'production'
    /** Calls the listener when the app comes to the front. */
    onFront: (listener: () => void) => void
}

/** This phone on the server of the screen. */
interface ThisPhone {
    /** Its row on the server. Null while it has none. */
    id: string | null
    registration: Registration
}

const NO_PHONE: ThisPhone = { id: null, registration: 'waiting' }

/** The server answered with an error code. With no answer, the error is that of `fetch`, or has the code `offline`. */
const isRefusal = (error: unknown) => error instanceof FerrobaseError && !isUnreached(error)

/** Longer than a slow push service, and shorter than the patience of a user on the settings screen. */
const TOKEN_MS = 20_000

export function createDeviceNotifications(options: DeviceOptions) {
    const { notifications, platform, environment, onFront } = options
    const permission = createDevicePermission(notifications)
    const local = createLocalNotifications(notifications, permission)
    const useThisPhone = create<ThisPhone>()(() => NO_PHONE)

    /** What each server got in this run, as `<session> <token>`. Each start of the app registers again. */
    const registered = new Map<string, string>()
    /** The servers that cannot push to this phone, because the last try to register did not work. */
    const failed = new Set<string>()
    const queues = new Map<string, Promise<void>>()
    const running = new Set<Promise<void>>()
    const users = new Map<string, string | null>()
    let loggedFailure: string | undefined

    /**
     * Only the name and the code: the message can have a token or a text in it. A phone with no push service fails each
     * time that the app comes to the front, and one line is enough.
     */
    function logFailure(context: string, error: unknown): void {
        const { name, code } = error as { name?: string; code?: string }
        const failure = `${context} ${name} ${code}`
        if (failure === loggedFailure) return
        loggedFailure = failure
        log.warn(context, 'a call for the notifications of the phone failed', { name, code })
    }

    /** The changes of the row on one server run one after the other. */
    function inOrder(url: string, work: () => Promise<void>): Promise<void> {
        const before = queues.get(url) ?? Promise.resolve()
        const next = before.then(work)
        queues.set(
            url,
            next.catch(() => {})
        )
        return next
    }

    function registrationOn(url: string): Registration {
        const saved = savedDevice(url)
        if (saved?.isRemoved) return 'removed'
        if (failed.has(url)) return 'failed'
        return saved?.id ? 'registered' : 'waiting'
    }

    function showThisPhone(): void {
        const url = currentDb()?.url
        const phone =
            url === undefined
                ? NO_PHONE
                : { id: savedDevice(url)?.id ?? null, registration: registrationOn(url) }
        useThisPhone.setState(phone)
    }

    function showFailure(db: Db): void {
        if (currentDb() !== db) return
        failed.add(db.url)
        showThisPhone()
    }

    async function register(db: Db, token: string): Promise<void> {
        const { url, userId, auth } = db
        // The server keeps a row for one session: the same user in a new session has none
        const session = auth.session?.id
        const isGone = () => auth.state !== 'signedIn' || auth.session?.id !== session
        const mark = `${session} ${token}`
        if (isGone() || savedDevice(url)?.isRemoved) return
        if (registered.get(url) !== mark) {
            const device = { platform, token, bundle: BUNDLE, environment }
            const answer = await auth.push.registerDevice(device).catch(error => {
                // The server refuses the device of a session that ended during the request
                if (isGone()) return null
                // With no answer of the server, it still has the row of the same token, and the phone gets its pushes
                const saved = savedDevice(url)
                const isStillThere = Boolean(saved?.id) && saved?.token === token
                if (!isStillThere || isRefusal(error)) showFailure(db)
                throw error
            })
            // A session that ended took its device with it, or gets the refusal of the server
            if (answer === null || isGone()) return
            const { id } = answer
            // A new token makes a new row, and the old one would get a push until the service refuses it
            const old = rowsOf(savedDevice(url)).filter(row => row !== id)
            saveDevice(url, { user: userId, id, token, old })
            registered.set(url, mark)
        }
        failed.delete(url)
        showThisPhone()
        await removeOld(url, auth)
    }

    /** Each row stays in the list until the server has it no more. */
    async function removeOld(url: string, auth: Auth): Promise<void> {
        for (const row of savedDevice(url)?.old ?? []) {
            await removeRow(auth, row)
            dropRow(url, row)
        }
    }

    /** Removes each row of this phone. */
    async function unregister({ url, userId, auth }: Db): Promise<void> {
        const saved = savedDevice(url)
        if (saved?.user !== userId || saved.isRemoved) return
        for (const row of rowsOf(saved)) {
            await removeRow(auth, row)
            dropRow(url, row)
        }
        registered.delete(url)
        forgetDevice(url)
        showThisPhone()
    }

    /** The phone asks its push service, which can take long or never answer. */
    async function askToken(): Promise<string> {
        let timer: ReturnType<typeof setTimeout> | undefined
        const limit = new Promise<never>((_resolve, reject) => {
            // Not a `DOMException`: React Native gives no such global
            const timedOut = Object.assign(new Error('no token'), { name: 'TimeoutError' })
            timer = setTimeout(() => reject(timedOut), TOKEN_MS)
        })
        try {
            return (await Promise.race([notifications.getDevicePushToken(), limit])).data
        } finally {
            clearTimeout(timer)
        }
    }

    /** Makes the row on the server agree with the permission of the phone. */
    async function followNow(newToken?: string): Promise<void> {
        const isOn = (await permission.refresh()) === 'on'
        const db = currentDb()
        // The server refuses to register a phone for the person whom an administrator looks as
        if (db === null || db.auth.impersonating) return
        if (!isOn) return inOrder(db.url, () => unregister(db))
        const token =
            newToken ??
            (await askToken().catch(error => {
                // Nobody knows if the token changed, so a phone with a row stays registered
                if (!savedDevice(db.url)?.id) showFailure(db)
                throw error
            }))
        await inOrder(db.url, () => register(db, token))
    }

    function follow(newToken?: string): void {
        const run = followNow(newToken)
            .catch(error => logFailure('core.notify.device', error))
            .finally(() => running.delete(run))
        running.add(run)
    }

    subscribeUsers((url, userId) => {
        // Each renewal of the session tells the same user again
        const saved = savedDevice(url)
        const before = users.get(url) ?? saved?.user
        users.set(url, userId)
        if (before === userId) return
        registered.delete(url)
        failed.delete(url)
        forgetDevice(url)
        showThisPhone()
        local.cleanUp().catch(error => logFailure('core.notify.clean-up', error))
    })
    let stopWatching: (() => void) | undefined

    /** A sign-in over a live session gives no new `Db`, but the new session has no row on the server. */
    function watchSession(): void {
        stopWatching?.()
        const auth = currentDb()?.auth
        let session = auth?.session?.id
        stopWatching = auth?.subscribe(() => {
            const next = auth.session?.id
            if (next === undefined || next === session) return
            session = next
            follow()
        })
    }

    subscribeDb(() => {
        showThisPhone()
        watchSession()
        follow()
    })
    watchSession()
    onFront(() => follow())
    // iOS also tells the token after each question for it, so a new question here would never end
    notifications.addPushTokenListener(({ data }) => follow(data))
    // The system asks for each notification that comes while the app is open
    notifications.setHandler({
        handleNotification: ({ request }) => {
            const { user } = request.content.data
            const isShown = typeof user !== 'string' || isSignedInHere(user)
            return {
                shouldShowBanner: isShown,
                shouldShowList: isShown,
                shouldPlaySound: isShown,
                shouldSetBadge: false,
            }
        },
    })
    // Not only at the question for the permission: Android 12 and older has no question
    notifications
        .setChannel(CHANNEL, { name: 'Notifications', importance: 'high' })
        .catch(error => logFailure('core.notify.channel', error))
    follow()

    /** Only from a press. False: the phone does not permit notifications. */
    async function ask(): Promise<boolean> {
        const isOn = await permission.ask()
        follow()
        return isOn
    }

    return {
        notifications,
        usePermission: permission.useStore,
        useThisPhone,
        local,
        ask,
        /** `ask`, and a phone that the user removed, or that is not registered, comes back. */
        turnOn: (): Promise<boolean> => {
            const url = currentDb()?.url
            if (url !== undefined) {
                const saved = savedDevice(url)
                if (saved) saveDevice(url, { ...saved, isRemoved: false })
                registered.delete(url)
                failed.delete(url)
                showThisPhone()
            }
            return ask()
        },
        /** Removes a phone of the user. When it is this one, it stays away until `turnOn` or the next sign-in. */
        removeDevice: async (auth: Auth, id: string): Promise<void> => {
            const db = currentDb()
            if (db === null || savedDevice(db.url)?.id !== id) return removeRow(auth, id)
            await inOrder(db.url, async () => {
                await unregister(db)
                if (currentDb() !== db) return
                saveDevice(db.url, { user: db.userId, id: null, isRemoved: true })
            })
            showThisPhone()
        },
        /** `ids` are the rows that work on the server, read after `id` was the row of this phone. */
        noteRows: (id: string | null, ids: string[]): void => {
            const url = currentDb()?.url
            if (url === undefined || id === null || ids.includes(id)) return
            if (savedDevice(url)?.id !== id) return
            // Somebody removed it in a browser, or the push service refused its token
            dropRow(url, id)
            registered.delete(url)
            failed.add(url)
            showThisPhone()
        },
        /** Only for tests: nothing runs any more. */
        idle: async (): Promise<void> => {
            while (running.size > 0) await Promise.all(running)
        },
    }
}
