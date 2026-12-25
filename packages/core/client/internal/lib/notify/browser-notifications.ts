import { newId } from '@ferrobase/client'
import type {
    LocalNotification,
    PlannedNotification,
} from '@tinycld/core/client/internal/lib/notify/local-types'
import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import { currentDb, type Db } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'

/** A browser fires a timer with a longer wait at once. */
const MAX_WAIT_MS = 2 ** 31 - 1

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const isAllowed = () => typeof Notification !== 'undefined' && Notification.permission === 'granted'

/** `db` ends with the sign-out of the user, and with the change to another one. */
function showFor(db: Db, { title, body, path }: LocalNotification): void {
    if (db.isClosed || !isAllowed()) return
    try {
        const shown = new Notification(title, { body })
        db.closed.addEventListener('abort', () => shown.close(), { once: true })
        shown.onclick = () => {
            const href = hrefOfNotification(path)
            shown.close()
            window.focus()
            if (href !== null && !db.isClosed) openPage(href as Href)
        }
    } catch (error) {
        // Chrome on Android shows a notification only from a service worker
        const { name } = error as Error
        log.debug('core.notify.browser', 'the browser refused a notification', { name })
    }
}

export function showInBrowser(notification: LocalNotification): void {
    const db = currentDb()
    if (db !== null) showFor(db, notification)
}

export function startTimer({
    triggerAt,
    identifier = newId(),
    ...notification
}: PlannedNotification): string | null {
    const db = currentDb()
    if (db === null || !isAllowed()) return null
    cancelTimer(identifier)
    const wait = () => {
        const ms = triggerAt.getTime() - Date.now()
        if (ms > 0) {
            timers.set(identifier, setTimeout(wait, Math.min(ms, MAX_WAIT_MS)))
            return
        }
        timers.delete(identifier)
        showFor(db, notification)
    }
    db.closed.addEventListener('abort', cancelAllTimers, { once: true })
    wait()
    return identifier
}

export function cancelTimer(identifier: string): void {
    clearTimeout(timers.get(identifier))
    timers.delete(identifier)
}

export function cancelAllTimers(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
}
