import {
    type EventPolicy,
    loadNotifyEvents,
    policyOf,
} from '@tinycld/core/client/internal/lib/notify/events-store'
import { notifySelf } from '@tinycld/core/client/internal/lib/notify/notify-self'
import { currentDb } from '@tinycld/core/client/lib/data'
import { isSessionEnd, isUnreached, logFailure } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import type { NotificationEvents, NotifyEventName } from '@tinycld/core/client/lib/notify/events'
import { useToastStore } from '@tinycld/core/client/lib/stores/toast-store'
import type { OwnNotification } from '@tinycld/core/shared/internal/lib/notify/own-notification'

const CONTEXT = 'core.notify'
const TOAST_MS = 4000

type Details = NonNullable<OwnNotification['details']>

/** What each event has, whatever its data is. */
interface Message {
    event: string
    title: string
    body?: string
    /** A page of the app, `/a/…` or `/p/…`. A press on the row of the bell opens it. */
    path?: string
    /** How long the message shows. The default is 4 seconds. */
    durationMs?: number
    data?: Details
}

export interface NotifyInput<Name extends NotifyEventName = NotifyEventName> extends Message {
    event: Name
    /** The bell keeps it in the row, so it has only plain values. */
    data?: NotificationEvents[Name] & Details
}

/** For an event that no package gave, or whose package did not load. The user still gets the message. */
const UNKNOWN: EventPolicy = { package: 'core', channels: ['toast'], variant: 'info' }

function showToast({ title, body, durationMs = TOAST_MS }: Message, { variant }: EventPolicy) {
    useToastStore.getState().addToast({ title, body, variant, duration: durationMs })
}

/** The server makes the row. With no user there is no list of notifications. */
async function askForRow({ event, title, body, path, data }: Message, type: string, pkg: string) {
    const connection = currentDb()?.connection
    if (connection === undefined) return
    try {
        await notifySelf(connection, { package: pkg, type, title, body, path, details: data })
    } catch (error) {
        if (isSessionEnd(error)) return
        if (isUnreached(error)) log.info(CONTEXT, 'no network, so the bell gets no row', { event })
        else logFailure(CONTEXT, error, { event })
    }
}

function dispatch(message: Message, policy: EventPolicy): void {
    const { channels } = policy
    if (channels.some(channel => channel === 'toast')) showToast(message, policy)
    if ('type' in policy && policy.channels.includes('bell')) {
        void askForRow(message, policy.type, policy.package)
    }
}

/** The files of the packages come some time after the start of the app. */
async function dispatchAfterLoad(message: Message): Promise<void> {
    const userId = currentDb()?.userId
    await loadNotifyEvents()
    // The message can name a record of the user before
    if (currentDb()?.userId !== userId) return
    const policy = policyOf(message.event)
    if (policy === undefined) {
        log.error(CONTEXT, new Error('No package gives the event'), { event: message.event })
    }
    dispatch(message, policy ?? UNKNOWN)
}

function emit<Name extends NotifyEventName>(input: NotifyInput<Name>): void {
    const policy = policyOf(input.event)
    if (policy === undefined) void dispatchAfterLoad(input)
    else dispatch(input, policy)
}

/**
 * Tells the user what happened. The policy of the event says where: in a message, and also in the list of the bell.
 *
 *     notify.emit({ event: 'widgets.order_sent', title: 'Order sent', data: { number: '42' } })
 *
 * The call never throws and waits for nothing. A row that the server refuses is only in the log.
 */
export const notify = { emit }
