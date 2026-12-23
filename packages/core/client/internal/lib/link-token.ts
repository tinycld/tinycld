import { tokenFromLocation } from '@ferrobase/client/auth'
import { requireAddress } from '@tinycld/core/client/internal/lib/server-origin'
import { tokenMark } from '@tinycld/core/client/internal/lib/token-mark'
import { errorToString } from '@tinycld/core/client/lib/errors'
import { useSyncExternalStore } from 'react'

/** The pages that a link with a token opens. The templates of the links on the server have the same paths. */
const LINK_PAGES = ['/a/accept-invite', '/a/reset-password', '/a/setup'] as const

export type LinkPage = (typeof LINK_PAGES)[number]

export interface TokenLink {
    page: LinkPage
    token: string
    /** The server that the token is for. Null on web, and in an app link that names none: the current server. */
    server: string | null
    /** Why the app refuses the server that the link names. The token must then not go to the current server. */
    refusal?: string
}

// Only in memory, never in a store of the device: who has the token has the account
let kept: TokenLink | null = null
let count = 0
/** The page of the kept link is not open yet, and One does not open it. */
let isLate = false
let readyRoots = 0
/** The number of the last link when the root ended. Null when no root ended since the last look. */
let rootEndedAt: number | null = null
/** The mark of the token of each link that opened and did not end, by the number of the link. */
const openMarks = new Map<number, number>()
const endedMarks = new Set<number>()
const MARKS_LIMIT = 50
const listeners = new Set<() => void>()
const rootEndListeners = new Set<() => void>()

/** Removes the oldest mark when there are too many. */
function limitMarks(marks: Map<number, number> | Set<number>): void {
    const [oldest] = marks.keys()
    if (marks.size > MARKS_LIMIT && oldest !== undefined) marks.delete(oldest)
}

function tellListeners(): void {
    for (const listener of [...listeners]) listener()
}

export function linkIn({ pathname, hash }: { pathname: string; hash: string }): TokenLink | null {
    const page = LINK_PAGES.find(path => path === pathname.replace(/\/$/, ''))
    const token = tokenFromLocation(hash)
    return page === undefined || token === null ? null : { page, token, server: null }
}

// Not `URL`: the one of React Native does not know the parts of a link with a scheme of its own
const LINK = /^([a-z][a-z0-9+.-]*):\/\/([^?]*)(\?.*)?$/i

/** The value of `server` in the search part of a link. Null when the link has none. */
function serverIn(search: string): string | null {
    try {
        const params = new URLSearchParams(search)
        // React Native gives `undefined` for a `server` with no `=`
        return params.has('server') ? (params.get('server') ?? '') : null
    } catch {
        // React Native throws for a `%` that is no escape. The link names a server that nobody can read.
        return ''
    }
}

function namedServer(named: string | null): Pick<TokenLink, 'server' | 'refusal'> {
    if (named === null) return { server: null }
    try {
        return { server: requireAddress(named) }
    } catch (error) {
        return { server: null, refusal: errorToString(error) }
    }
}

/** The page for a link that this app cannot use. It says that the link in the mail still works. */
const UNSUPPORTED_LINK = '/a/unsupported-link'

/**
 * The page `/api/auth/open/<name>` of the server fills `{page}` of the setting `auth.app.link` with a name of its own,
 * which is not the path of a page of the app.
 */
const PAGES_OF_THE_SERVER = new Map<string, string>([
    ['/a/reset', '/a/reset-password'],
    ['/a/invite', '/a/accept-invite'],
    ['/a/verify', UNSUPPORTED_LINK],
    ['/a/email-change', UNSUPPORTED_LINK],
])

interface UrlWithToken {
    /** Null when the app has no page that uses the token. */
    link: TokenLink | null
    /** For One, which opens the page from it. */
    urlWithoutToken: string
}

/**
 * The token link in a URL that opened the native app. Null when the URL can go to One as it is. An https link names its server by its host, and a `tinycld:` link
 * by a parameter:
 *
 *     https://cloud.example.com/a/accept-invite#token=…
 *     tinycld://a/accept-invite?server=https%3A%2F%2Fcloud.example.com#token=…
 *     tinycld://a/invite?server=https%3A%2F%2Fcloud.example.com#token=…
 */
export function linkInUrl(url: string): UrlWithToken | null {
    const [urlWithoutHash = '', ...afterHash] = url.split('#')
    const hash = afterHash.join('#')
    // Also a token that no page uses must not go to One, which keeps the address in its state
    const unused =
        tokenFromLocation(hash) === null ? null : { link: null, urlWithoutToken: urlWithoutHash }
    const [, scheme, place, search = ''] = LINK.exec(urlWithoutHash) ?? []
    if (scheme === undefined || place === undefined) return unused
    const isWeb = /^https?$/i.test(scheme)
    const slash = place.indexOf('/')
    if (slash === -1) return unused
    const given = isWeb ? place.slice(slash) : `/${place.replace(/^\/|\/$/g, '')}`
    const page = isWeb ? undefined : PAGES_OF_THE_SERVER.get(given)
    const urlWithoutToken = page === undefined ? urlWithoutHash : `${scheme}:/${page}${search}`
    if (page === UNSUPPORTED_LINK) return { link: null, urlWithoutToken }
    const link = linkIn({ pathname: page ?? given, hash })
    if (link === null) return unused
    const named = isWeb ? `${scheme}://${place.slice(0, slash)}` : serverIn(search)
    return { link: { ...link, ...namedServer(named) }, urlWithoutToken }
}

/**
 * Keeps the token of the link that opened the app, in place of the last one. Gives the number of the link. A link is late
 * when One cannot open its page: then `useLateLink` opens it.
 */
export function keepLink(link: TokenLink | null, late = { isLate: false }): number {
    kept = link
    isLate = late.isLate
    count += 1
    if (link !== null) {
        const mark = tokenMark(link.token)
        openMarks.set(count, mark)
        limitMarks(openMarks)
        // The user can close a link and open it again. A read of the start link does not come here with an ended token.
        endedMarks.delete(mark)
    }
    tellListeners()
    return count
}

/** The page that must still open for the last link, or null. */
export const lateLinkPage = (): LinkPage | null => (isLate && kept !== null ? kept.page : null)

/** The page of the last link is open. From now on the user can leave it. */
export function settleLateLink(): void {
    isLate = false
    tellListeners()
}

/** True while One can navigate. It then opens the page of each link that comes. */
export const canOneOpenLinks = (): boolean => readyRoots > 0

/** For a root that is ready. Gives the function for its end: the old root can end after the new one is ready. */
export function letOneOpenLinks(): () => void {
    readyRoots += 1
    return () => {
        readyRoots -= 1
    }
}

/** The activity ended, and the JavaScript goes on. The next activity has a new root. */
export function endRoot(): void {
    rootEndedAt = count
    for (const listener of rootEndListeners) listener()
}

export function onRootEnd(listener: () => void): void {
    rootEndListeners.add(listener)
}

/** True one time after the end of a root, when no link came since. */
export function takeRootEnd(): boolean {
    const isNewRoot = rootEndedAt === count
    rootEndedAt = null
    return isNewRoot
}

/** The number of the last link. 0 before the first one. */
export const lastLinkNumber = (): number => count

/** False when a second link opened after the link with this number. */
export const isLastLink = (linkNumber: number): boolean => linkNumber === count

/** True when a link with this token came to its end: the user sent its form, or closed it. */
export const hasEnded = (token: string): boolean => endedMarks.has(tokenMark(token))

/** True when a link with this token opened before, also when another link took its place. */
export const hasOpened = (token: string): boolean =>
    hasEnded(token) || [...openMarks.values()].includes(tokenMark(token))

/**
 * Opens the page of the kept link again, when `token` is its token. The number of the link stays, so a card that asks
 * the user about its server stays the same card.
 */
export function reopenKeptLink(token: string): boolean {
    if (kept?.token !== token) return false
    isLate = true
    tellListeners()
    return true
}

function endToken(linkNumber: number): void {
    const mark = openMarks.get(linkNumber)
    if (mark === undefined) return
    openMarks.delete(linkNumber)
    endedMarks.add(mark)
    limitMarks(endedMarks)
}

/**
 * The end of a form that a link opened. It forgets the token and gives true. It gives false when a second link opened
 * while the form was sent: the token is then of that link, and its page must stay on the screen.
 */
export function finishLink(linkNumber: number): boolean {
    endToken(linkNumber)
    if (!isLastLink(linkNumber)) return false
    forgetLinkToken()
    return true
}

/** The link that opened `page`, or null. A reload of a web page forgets it. */
export const keptLink = (page: LinkPage): TokenLink | null => (kept?.page === page ? kept : null)

/** For the end of the last link. An open page keeps its own copy of the token, and the number stays, so it stays open. */
export function forgetLinkToken(): void {
    endToken(count)
    kept = null
    settleLateLink()
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export const useLateLinkPage = () => useSyncExternalStore(subscribe, lateLinkPage, () => null)

/** The number of the last link. It changes when a second link opens the native app while its page is on the screen. */
export const useLinkNumber = () => useSyncExternalStore(subscribe, lastLinkNumber, lastLinkNumber)
