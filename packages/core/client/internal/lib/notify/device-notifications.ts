// The phone of the user: its registration for pushes, and the notifications that it shows. The native module comes in as
// an argument, so the tests run it with real servers.
import type { Auth } from '@ferrobase/client/auth'
import type { DeviceNotificationsApi } from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import { createDevicePermission } from '@tinycld/core/client/internal/lib/notify/device-permission'
import { createLocalNotifications } from '@tinycld/core/client/internal/lib/notify/local-notifications'
import { removeRow } from '@tinycld/core/client/internal/lib/notify/remove-device'
import {
    forgetDevice,
    removeAtSignOut,
    saveDevice,
    savedDevice,
} from '@tinycld/core/client/internal/lib/notify/saved-device'
import { isSignedInHere } from '@tinycld/core/client/internal/lib/notify/signed-in-users'
import { currentDb, type Db, subscribeDb } from '@tinycld/core/client/lib/data'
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
    /** The user removed it in this run of the app, so it does not register again by itself. */
    isRemoved: boolean
}

const NO_PHONE: ThisPhone = { id: null, isRemoved: false }

export function createDeviceNotifications(options: DeviceOptions) {
    const { notifications, platform, environment, onFront } = options
    const permission = createDevicePermission(notifications)
    const local = createLocalNotifications(notifications, permission)
    const useThisPhone = create<ThisPhone>()(() => NO_PHONE)

    /** What each server got in this run, as `<user> <token>`. Each start of the app registers again. */
    const registered = new Map<string, string>()
    /** The servers whose user signs out now, and those whose user removed this phone. */
    const leaving = new Set<string>()
    const removed = new Set<string>()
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

    function showThisPhone(): void {
        const url = currentDb()?.url
        const phone =
            url === undefined
                ? NO_PHONE
                : { id: savedDevice(url)?.id ?? null, isRemoved: removed.has(url) }
        useThisPhone.setState(phone)
    }

    async function register({ url, userId, auth }: Db, token: string): Promise<void> {
        const isGone = () => auth.state !== 'signedIn' || auth.user?.id !== userId
        const mark = `${userId} ${token}`
        if (isGone() || leaving.has(url) || removed.has(url)) return
        if (registered.get(url) === mark) return
        const device = { platform, token, bundle: BUNDLE, environment }
        const { id } = await auth.push.registerDevice(device)
        // The sign-out did not wait so long. Its user has no more calls, so the row stays (G129)
        if (isGone()) return
        const before = savedDevice(url)
        saveDevice(url, { user: userId, id })
        registered.set(url, mark)
        showThisPhone()
        // A new token makes a new row, and the old one would get a push until the service refuses it
        if (before?.user === userId && before.id !== id) await removeRow(auth, before.id)
    }

    async function unregister({ url, userId, auth }: Db): Promise<void> {
        const saved = savedDevice(url)
        if (saved?.user !== userId || leaving.has(url)) return
        await removeRow(auth, saved.id)
        registered.delete(url)
        forgetDevice(url)
        showThisPhone()
    }

    /** Makes the row on the server agree with the permission of the phone. */
    async function followNow(newToken?: string): Promise<void> {
        const isOn = (await permission.refresh()) === 'on'
        const db = currentDb()
        // The server refuses to register a phone for the person whom an administrator looks as
        if (db === null || db.auth.impersonating) return
        if (!isOn) return inOrder(db.url, () => unregister(db))
        // It can take long: the phone asks its push service
        const token = newToken ?? (await notifications.getDevicePushToken()).data
        await inOrder(db.url, () => register(db, token))
    }

    function follow(newToken?: string): void {
        const run = followNow(newToken)
            .catch(error => logFailure('core.notify.device', error))
            .finally(() => running.delete(run))
        running.add(run)
    }

    removeAtSignOut(inOrder, url => leaving.add(url))
    subscribeUsers((url, userId) => {
        // Each renewal of the session tells the same user again
        const before = users.get(url) ?? savedDevice(url)?.user
        users.set(url, userId)
        if (before === userId) return
        registered.delete(url)
        leaving.delete(url)
        removed.delete(url)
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
        /** `ask`, and the phone that the user removed comes back. */
        turnOn: (): Promise<boolean> => {
            const url = currentDb()?.url
            if (url !== undefined) removed.delete(url)
            showThisPhone()
            return ask()
        },
        /** Removes a phone of the user, which can be this one. */
        removeDevice: async (auth: Auth, id: string): Promise<void> => {
            const db = currentDb()
            if (db === null || savedDevice(db.url)?.id !== id) return removeRow(auth, id)
            removed.add(db.url)
            await inOrder(db.url, () => unregister(db)).catch(error => {
                removed.delete(db.url)
                throw error
            })
            showThisPhone()
        },
        /** Only for tests: nothing runs any more. */
        idle: async (): Promise<void> => {
            while (running.size > 0) await Promise.all(running)
        },
    }
}
