import { newId } from '@ferrobase/client'
import { allOf } from '@tinycld/core/client/internal/lib/notify/all-of'
import {
    CHANNEL,
    type DeviceNotificationsApi,
} from '@tinycld/core/client/internal/lib/notify/device-notifications-api'
import type { DevicePermission } from '@tinycld/core/client/internal/lib/notify/device-permission'
import type {
    LocalNotification,
    PlannedNotification,
} from '@tinycld/core/client/internal/lib/notify/local-types'
import {
    isSignedInHere,
    knownServers,
    userOn,
} from '@tinycld/core/client/internal/lib/notify/signed-in-users'
import { currentDb, type Db } from '@tinycld/core/client/lib/data'

type Notifications = Pick<
    DeviceNotificationsApi,
    | 'cancelScheduled'
    | 'dismiss'
    | 'dismissAll'
    | 'getAllScheduled'
    | 'getPresented'
    | 'schedule'
    | 'setChannel'
>

/** The user of a notification that the app made itself is on one server. */
const isOf = (data: Record<string, unknown>, url: string, user: string) =>
    data.server === url && data.user === user

/** The notifications that the app itself puts on the phone. Each one belongs to the user who is signed in. */
export function createLocalNotifications(
    notifications: Notifications,
    { refresh }: Pick<DevicePermission, 'refresh'>
) {
    // Two servers, or two users after each other, can have the same identifier
    const idOf = ({ url, userId }: Db, identifier: string) => `${url} ${userId} ${identifier}`

    async function put(notification: LocalNotification, identifier: string, seconds: number) {
        const db = currentDb()
        if (db === null || (await refresh()) !== 'on' || !isSignedIn(db)) return null
        const { title, body, path } = notification
        const data = { ...(path !== undefined && { path }), user: db.userId, server: db.url }
        await notifications.setChannel(CHANNEL, { name: 'Notifications', importance: 'high' })
        await notifications.schedule({
            identifier: idOf(db, identifier),
            content: { title, body, data, sound: true },
            // Not a date: iOS keeps the time on the clock, and a reminder would move in another time zone
            trigger: seconds > 0 ? { type: 'timeInterval', seconds, channelId: CHANNEL } : null,
        })
        // The sign-out came while the phone took it
        if (!isSignedIn(db)) await cleanUp()
        return identifier
    }

    const isSignedIn = ({ url, userId }: Db) => userOn(url) === userId

    /** Takes away what is for a user who is not signed in any more. */
    const cleanUp = () => allOf([() => cancelPlanned(isOfGoneUser), dismissShown], step => step())

    async function cancelPlanned(isOver: (data: Record<string, unknown>) => boolean) {
        const planned = await notifications.getAllScheduled()
        await allOf(
            planned.filter(({ content }) => isOver(content.data)),
            ({ identifier }) => notifications.cancelScheduled(identifier)
        )
    }

    async function dismissShown(): Promise<void> {
        // Undefined is a user whom the server did not confirm yet
        if (knownServers().every(url => userOn(url) === null)) return notifications.dismissAll()
        const shown = await notifications.getPresented()
        await allOf(
            shown.filter(({ request }) => isOfGoneUser(request.content.data)),
            ({ request }) => notifications.dismiss(request.identifier)
        )
    }

    return {
        cleanUp,
        show: async (notification: LocalNotification): Promise<void> => {
            await put(notification, newId(), 0)
        },
        schedule: ({ triggerAt, identifier, ...notification }: PlannedNotification) => {
            const seconds = Math.ceil((triggerAt.getTime() - Date.now()) / 1000)
            return put(notification, identifier ?? newId(), seconds)
        },
        cancel: async (identifier: string): Promise<void> => {
            const db = currentDb()
            if (db !== null) await notifications.cancelScheduled(idOf(db, identifier))
        },
        cancelAll: async (): Promise<void> => {
            const db = currentDb()
            if (db === null) return
            await cancelPlanned(data => isOf(data, db.url, db.userId))
        },
    }
}

/** A push names no server, so its user can be on any of them. */
function isOfGoneUser({ user, server }: Record<string, unknown>): boolean {
    if (typeof user !== 'string') return false
    if (typeof server !== 'string') return !isSignedInHere(user)
    const now = userOn(server)
    return now !== undefined && now !== user
}
