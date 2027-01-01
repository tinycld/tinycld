import {
    canOneOpenLinks,
    hasEnded,
    hasOpened,
    isLastLink,
    keepLink,
    lastLinkNumber,
    linkInUrl,
    onRootEnd,
    reopenKeptLink,
    type TokenLink,
    takeRootEnd,
} from '@tinycld/core/client/internal/lib/link-token'
import { log } from '@tinycld/core/client/lib/logger'
import { AppState, Linking } from 'react-native'

const withoutToken = (url: string): string => linkInUrl(url)?.urlWithoutToken ?? url

/** Keeps the link. The log gets the name of the page only: a token or the address of a server must not be in it. */
function take(link: TokenLink, late: { isLate: boolean }, from: 'start' | 'event'): void {
    log.debug('core.link-token', 'a link opened the app', { page: link.page, from, ...late })
    keepLink(link, late)
}

/**
 * Android gives the same start link at each read, so a link that opened before must not come back. But the first read of
 * a new activity can give a link that the user opened again. Then only a link that came to its end stays closed.
 */
function takeStartLink(link: TokenLink, isNewActivity: boolean): void {
    if (isNewActivity && reopenKeptLink(link.token)) {
        log.debug('core.link-token', 'a new activity opens the last link again', {
            page: link.page,
        })
        return
    }
    const isOld = isNewActivity ? hasEnded(link.token) : hasOpened(link.token)
    // Late: One stops its wait for a slow answer, so nobody knows here if One opens the page
    if (!isOld) take(link, { isLate: true }, 'start')
}

/** The last link that started an activity, and the one that was it at a sign-out. */
let lastStart: string | null = null
let forgotten: string | null = null

/**
 * For a sign-out. Android gives the start link again to a new activity, and its query can hold what the user typed: from
 * now on, that link comes without its query and its `#` part.
 *
 * A limit: the mark is in memory only. When Android ends the process and then gives the start link again, the query
 * comes back, to a start with no session. The app does not store the address to close this: it holds what a user typed.
 */
export function forgetStartLink(): void {
    forgotten = lastStart
}

const forOne = (url: string): string =>
    url === forgotten ? (url.split(/[?#]/, 1)[0] ?? '') : withoutToken(url)

/** Reads the link that started the activity. A link that came during the read is newer, and stays. */
async function readStartLink(
    read: typeof Linking.getInitialURL,
    isNewActivity: () => boolean
): Promise<string | null> {
    const before = lastLinkNumber()
    const url = await read()
    if (!url) return null
    const link = linkInUrl(url)?.link
    if (link && isLastLink(before)) takeStartLink(link, isNewActivity())
    lastStart = url
    return forOne(url)
}

function takeEventLink(url: string): void {
    const link = linkInUrl(url)?.link
    if (link) take(link, { isLate: !canOneOpenLinks() }, 'event')
}

/**
 * Takes the token of an invite, a reset or a setup link out of each link that opens the app. One reads the links with
 * `Linking` and puts them in its navigation state, so `Linking` itself gives them without the token. The root layout
 * calls it at module scope, before One reads the first link.
 */
export function acceptLinkToken(): void {
    // Each read asks again: on Android, a link can start a new activity while the JavaScript of the old one still runs
    const readStart = Linking.getInitialURL.bind(Linking)
    Linking.getInitialURL = () => readStartLink(readStart, () => false)

    // Android gives the link of the old activity until the new one is on the screen, and One reads before that. The old
    // root can end before the new activity is on the screen, or after it.
    const readAgain = () => {
        if (AppState.currentState !== 'active') return
        readStartLink(readStart, takeRootEnd).catch((error: unknown) =>
            log.error('core.link-token', error)
        )
    }
    AppState.addEventListener('change', readAgain)
    onRootEnd(readAgain)

    // Its own listener: One listens only after its first render, and nobody would get a link that comes before
    const listen = Linking.addEventListener.bind(Linking)
    listen('url', ({ url }) => takeEventLink(url))
    Linking.addEventListener = (type, listener) =>
        listen(type, event => listener({ ...event, url: withoutToken(event.url) }))
}
