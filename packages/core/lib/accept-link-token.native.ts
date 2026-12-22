import {
    canOneOpenLinks,
    hasOpened,
    isKnownToken,
    isLastLink,
    keepLink,
    lastLinkNumber,
    linkInUrl,
    type TokenLink,
} from '@tinycld/core/lib/link-token'
import { log } from '@tinycld/core/lib/logger'
import { AppState, Linking } from 'react-native'

const withoutToken = (url: string): string => linkInUrl(url)?.urlWithoutToken ?? url

/** Keeps the link. The log gets the name of the page only: a token or the address of a server must not be in it. */
function take(link: TokenLink, late: { isLate: boolean }, from: 'start' | 'event'): void {
    log.debug('core.link-token', 'a link opened the app', { page: link.page, from, ...late })
    keepLink(link, late)
}

/**
 * Reads the link that started the activity, and keeps it unless `isOld` knows its token. A link that came during the
 * read is newer, and stays.
 */
async function readStartLink(
    read: typeof Linking.getInitialURL,
    isOld: (token: string) => boolean
): Promise<string | null> {
    const before = lastLinkNumber()
    const url = await read()
    if (!url) return null
    const link = linkInUrl(url)?.link
    // Late: One stops its wait for a slow answer, so nobody knows here if One opens the page
    if (link !== undefined && !isOld(link.token) && isLastLink(before)) {
        take(link, { isLate: true }, 'start')
    }
    return withoutToken(url)
}

function takeEventLink(url: string): void {
    const link = linkInUrl(url)?.link
    if (link !== undefined) take(link, { isLate: !canOneOpenLinks() }, 'event')
}

/**
 * Takes the token of an invite, a reset or a setup link out of each link that opens the app. One reads the links with
 * `Linking` and puts them in its navigation state, so `Linking` itself gives them without the token. The root layout
 * calls it at module scope, before One reads the first link.
 */
export function acceptLinkToken(): void {
    // Each read asks again: on Android, a link can start a new activity while the JavaScript of the old one still runs
    const readStart = Linking.getInitialURL.bind(Linking)
    Linking.getInitialURL = () => readStartLink(readStart, isKnownToken)

    // Android gives the link of the old activity until the new one is on the screen, and One reads before that. The
    // answer stays the same at each return to the app, so a link that opened before must not come back.
    AppState.addEventListener('change', state => {
        if (state !== 'active') return
        readStartLink(readStart, hasOpened).catch((error: unknown) =>
            log.error('core.link-token', error)
        )
    })

    // Its own listener: One listens only after its first render, and nobody would get a link that comes before
    const listen = Linking.addEventListener.bind(Linking)
    listen('url', ({ url }) => takeEventLink(url))
    Linking.addEventListener = (type, listener) =>
        listen(type, event => listener({ ...event, url: withoutToken(event.url) }))
}
