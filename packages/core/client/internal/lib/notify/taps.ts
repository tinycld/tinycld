import { hrefOfNotification } from '@tinycld/core/client/internal/lib/notify/open-notification'

/** After this time, a page that opens by itself would be a surprise. */
export const TAP_WAIT_MS = 10 * 60 * 1000

interface TapNotifications {
    getPendingResponses: () => {
        notification: {
            request: { identifier: string; content: { data: Record<string, unknown> } }
        }
    }[]
    acknowledgeResponse: (identifier: string) => void
    addResponseReceivedListener: (listener: () => void) => unknown
}

interface View {
    /** The server on the screen. */
    current: string | null
    servers: string[]
    userOn: (url: string) => string | null | undefined
}

interface TapOptions {
    notifications: TapNotifications
    read: () => View
    /** Calls the listener when the server on the screen or a user changes. */
    onChange: (listener: () => void) => void
    open: (href: string) => void
    /** False when the app does not go to that server. The tap then opens nothing. */
    switchTo: (url: string) => boolean
    now?: () => number
}

interface Tap {
    href: string
    user: string
    /** Only a notification that the app made itself names its server: the server does not know its own address. */
    server: unknown
    at: number
    hasSwitched: boolean
}

function tapOf(data: Record<string, unknown>, at: number): Tap | null {
    const href = hrefOfNotification(data.path)
    if (href === null || typeof data.user !== 'string') return null
    return { href, user: data.user, server: data.server, at, hasSwitched: false }
}

type Step = 'open' | 'wait' | 'drop' | { switchTo: string }

function stepOf({ user, server, hasSwitched }: Tap, { current, servers, userOn }: View): Step {
    const isPossible = (url: string) => server === undefined || server === url
    // The server on the screen comes first: two servers can have a user with the same id
    if (current !== null && isPossible(current) && userOn(current) === user) return 'open'
    const other = servers.find(url => url !== current && isPossible(url) && userOn(url) === user)
    if (other !== undefined && !hasSwitched) return { switchTo: other }
    if (current === null || !isPossible(current)) return 'drop'
    // Nobody is signed in, or the app does not know it yet
    return userOn(current) == null ? 'wait' : 'drop'
}

/**
 * Opens the page of a notification that the user pressed: at once, after the start of the app, or after the sign-in of
 * its user. The page of one user never opens for another one.
 *
 * It reads the taps from the list of the native module, and not from the event. The tap that starts the app is in the
 * list before any JavaScript runs, and some systems tell it in an event too.
 */
export function createTaps(options: TapOptions) {
    const { notifications, read, onChange, open, switchTo, now = Date.now } = options
    let waiting: Tap | null = null
    let isReady = false

    function follow(): void {
        if (waiting === null || !isReady) return
        const tap = waiting
        const step = now() - tap.at > TAP_WAIT_MS ? 'drop' : stepOf(tap, read())
        if (step === 'wait') return
        // Before the next call: it can come back here
        waiting = null
        if (step === 'open') open(tap.href)
        if (typeof step !== 'object') return
        if (!switchTo(step.switchTo)) return
        waiting ??= { ...tap, hasSwitched: true }
        follow()
    }

    function take(): void {
        const responses = notifications.getPendingResponses()
        for (const { notification } of responses) {
            notifications.acknowledgeResponse(notification.request.identifier)
        }
        const last = responses.at(-1)
        if (last === undefined) return
        waiting = tapOf(last.notification.request.content.data, now())
        follow()
    }

    notifications.addResponseReceivedListener(take)
    onChange(follow)
    take()

    return {
        /** The pages of the app can open from now on. */
        setReady(): void {
            isReady = true
            follow()
        },
    }
}
