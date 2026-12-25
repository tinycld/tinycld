// The phone of the user: its registration for pushes, and the notifications that it shows. The native module comes in as
// an argument, so the tests run it with real servers.
import { FerrobaseError } from '@ferrobase/client'
import type { Auth } from '@ferrobase/client/auth'
import { allOf } from '@tinycld/core/client/internal/lib/notify/all-of'
import {
    CHANNEL,
    type DeviceNotificationsApi,
} from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { createDevicePermission } from '@tinycld/core/client/internal/lib/notify/device-permission'
import { removeRowsFrom } from '@tinycld/core/client/internal/lib/notify/leave-server'
import { createLocalNotifications } from '@tinycld/core/client/internal/lib/notify/local-notifications'
import type { Registration } from '@tinycld/core/client/internal/lib/notify/phone-step'
import {
    inRemovalTime,
    removeDevicesBeforeSignOut,
} from '@tinycld/core/client/internal/lib/notify/remove-at-sign-out'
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
import { currentSession, subscribeUsers } from '@tinycld/core/client/lib/session'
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

    /** What each server got in this run, as `<user> <token>`. Each start of the app registers again. */
    const registered = new Map<string, string>()
    /** The servers that cannot push to this phone, because the last try to register did not work. */
    const failed = new Set<string>()
    /** The rows of the users who left. The request of their sign-out removes them (G129). */
    const leaving = new Map<string, string[]>()
    /** The servers that go out of the list now. Only in memory: after a new start, the phone registers again. */
    const departing = new Set<string>()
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

    function leave(url: string, rows: string[]): void {
        leaving.set(url, [...(leaving.get(url) ?? []), ...rows])
    }

    function showFailure(db: Db): void {
        if (currentDb() !== db) return
        failed.add(db.url)
        showThisPhone()
    }

    async function register(db: Db, token: string): Promise<void> {
        const { url, userId, auth } = db
        const isGone = () => auth.state !== 'signedIn' || auth.user?.id !== userId
        const mark = `${userId} ${token}`
        if (isGone() || departing.has(url) || savedDevice(url)?.isRemoved) return
        if (registered.get(url) !== mark) {
            const device = { platform, token, bundle: BUNDLE, environment }
            const { id } = await auth.push.registerDevice(device).catch(error => {
                // With no answer of the server, it still has the row of the same token, and the phone gets its pushes
                const saved = savedDevice(url)
                const isStillThere = Boolean(saved?.id) && saved?.token === token
                if (!isStillThere || isRefusal(error)) showFailure(db)
                throw error
            })
            // The request of the sign-out waits behind this one
            if (isGone()) return leave(url, [id])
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
            timer = setTimeout(() => reject(new DOMException('no token', 'TimeoutError')), TOKEN_MS)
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

    removeDevicesBeforeSignOut((url, remove) =>
        inOrder(url, async () => {
            const rows = leaving.get(url) ?? []
            leaving.delete(url)
            await allOf(rows, remove)
        })
    )
    subscribeUsers((url, userId) => {
        // Each renewal of the session tells the same user again
        const saved = savedDevice(url)
        const before = users.get(url) ?? saved?.user
        users.set(url, userId)
        if (before === userId) return
        // `Auth` tells this before it sends the request that ends the session
        leave(url, rowsOf(saved))
        registered.delete(url)
        failed.delete(url)
        forgetDevice(url)
        showThisPhone()
        local.cleanUp().catch(error => logFailure('core.notify.clean-up', error))
    })
    subscribeDb(() => {
        showThisPhone()
        follow()
    })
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
        /**
         * Before a server goes out of the list of the app: the sign-out has no good token for a server that is not on
         * the screen (G129). Never rejects, and ends after `REMOVAL_MS` at the latest.
         */
        leaveServer: async (url: string): Promise<void> => {
            // No registration may take the place of a row that goes
            departing.add(url)
            try {
                await inRemovalTime(async signal => {
                    const session = currentSession()
                    if (session?.url === url) {
                        // The request of the sign-out then removes the phone, with the token that this gets
                        if (rowsOf(savedDevice(url)).length > 0) await session.auth.accessToken()
                        return
                    }
                    // In the queue: a registration that is on its way makes its row first
                    await inOrder(url, async () => {
                        signal.throwIfAborted()
                        const rows = rowsOf(savedDevice(url))
                        if (rows.length === 0) return
                        const onRemoved = (row: string) => dropRow(url, row)
                        await removeRowsFrom({ url, rows, signal, onRemoved })
                    })
                })
            } finally {
                // In the queue, so a registration that came during the removal still finds the server here. Nobody
                // waits for it: a request without an answer must not keep the server in the list
                void inOrder(url, async () => {
                    departing.delete(url)
                })
            }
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
