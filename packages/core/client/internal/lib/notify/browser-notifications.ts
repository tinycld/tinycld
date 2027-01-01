import { newId } from '@ferrobase/client'
import type {
    LocalNotification,
    PlannedNotification,
} from '@tinycld/core/client/internal/lib/notify/local-types'
import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'
import { currentDb, type Db, subscribeDb } from '@tinycld/core/client/lib/data'
import { log } from '@tinycld/core/client/lib/logger'
import { openPage } from '@tinycld/core/client/lib/open-page'
import type { Href } from 'one'

/** A browser fires a timer with a longer wait at once. */
const MAX_WAIT_MS = 2 ** 31 - 1

const timers = new Map<string, ReturnType<typeof setTimeout>>()

const isAllowed = () => typeof Notification !== 'undefined' && Notification.permission === 'granted'

const onScreen = new Set<Notification>()

/** A server and a user. The same one can get a new `Db`, when the app connects again. */
const ownerOf = (db: Db | null) => (db === null ? null : `${db.url} ${db.userId}`)

/** Whose notifications show and wait. */
let owner: string | null = null

// What one user got must not show to the next one, nor after a sign-out
subscribeDb(() => {
    if (ownerOf(currentDb()) === owner) return
    cancelAllTimers()
    for (const shown of onScreen) shown.close()
    onScreen.clear()
    owner = ownerOf(currentDb())
})

/** `identifier` is the one that the caller gave to a plan: two tabs with the same plan then show one notification. */
function show({ title, body, path }: LocalNotification, identifier?: string): void {
    if (currentDb() === null || !isAllowed()) return
    owner = ownerOf(currentDb())
    const shownFor = owner
    // The server and the user are in the tag: one browser can have two sign-ins
    const tag = identifier === undefined ? undefined : `${shownFor} ${identifier}`
    try {
        const shown = new Notification(title, { body, tag })
        onScreen.add(shown)
        shown.onclose = () => onScreen.delete(shown)
        shown.onclick = () => {
            const href = hrefOfNotification(path)
            shown.close()
            window.focus()
            if (href !== null && ownerOf(currentDb()) === shownFor) openPage(href as Href)
        }
    } catch (error) {
        // Chrome on Android shows a notification only from a service worker
        const { name } = error as Error
        log.debug('core.notify.browser', 'the browser refused a notification', { name })
    }
}

export const showInBrowser = (notification: LocalNotification): void => show(notification)

export function startTimer({
    triggerAt,
    identifier,
    ...notification
}: PlannedNotification): string | null {
    const db = currentDb()
    if (db === null || !isAllowed()) return null
    const id = identifier ?? newId()
    cancelTimer(id)
    owner = ownerOf(db)
    const wait = () => {
        const ms = triggerAt.getTime() - Date.now()
        if (ms > 0) {
            timers.set(id, setTimeout(wait, Math.min(ms, MAX_WAIT_MS)))
            return
        }
        timers.delete(id)
        show(notification, identifier)
    }
    wait()
    return id
}

export function cancelTimer(identifier: string): void {
    clearTimeout(timers.get(identifier))
    timers.delete(identifier)
}

export function cancelAllTimers(): void {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
}
