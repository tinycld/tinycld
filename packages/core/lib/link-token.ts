import { tokenFromLocation } from '@ferrobase/client/auth'
import { errorToString } from '@tinycld/core/lib/errors'
import { requireAddress } from '@tinycld/core/lib/server-origin'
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
let oneOpensLinks = false
/** The token of each link that opened, by the number of the link. */
const tokens = new Map<number, string>()
const endedTokens = new Set<string>()
const listeners = new Set<() => void>()

function tellListeners(): void {
    for (const listener of [...listeners]) listener()
}

export function linkIn({ pathname, hash }: { pathname: string; hash: string }): TokenLink | null {
    const page = LINK_PAGES.find(path => path === pathname.replace(/\/$/, ''))
    const token = tokenFromLocation(hash)
    return page === undefined || token === null ? null : { page, token, server: null }
}

// Not `URL`: the one of React Native does not know the parts of a link with a scheme of its own
const LINK = /^([a-z][a-z0-9+.-]*):\/\/([^?#]*)(\?[^#]*)?(#.*)?$/i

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

/**
 * The token link in a URL that opened the native app. An https link names its server by its host, and a `tinycld:` link
 * by a parameter:
 *
 *     https://cloud.example.com/a/accept-invite#token=…
 *     tinycld://a/accept-invite?server=https%3A%2F%2Fcloud.example.com#token=…
 */
export function linkInUrl(url: string): { link: TokenLink; urlWithoutToken: string } | null {
    const [, scheme, place, search = '', hash = ''] = LINK.exec(url) ?? []
    if (scheme === undefined || place === undefined) return null
    const isWeb = /^https?$/i.test(scheme)
    const slash = place.indexOf('/')
    const pathname = isWeb ? place.slice(slash) : `/${place.replace(/^\//, '')}`
    const link = slash === -1 ? null : linkIn({ pathname, hash })
    if (link === null) return null
    const named = isWeb ? `${scheme}://${place.slice(0, slash)}` : serverIn(search)
    return {
        link: { ...link, ...namedServer(named) },
        urlWithoutToken: url.slice(0, url.length - hash.length),
    }
}

/**
 * Keeps the token of the link that opened the app, in place of the last one. Gives the number of the link. A link is late
 * when One cannot open its page: then `useLateLink` opens it.
 */
export function keepLink(link: TokenLink | null, late = { isLate: false }): number {
    kept = link
    isLate = late.isLate
    count += 1
    if (link !== null) tokens.set(count, link.token)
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
export const canOneOpenLinks = (): boolean => oneOpensLinks

export function setOneOpensLinks(can: boolean): void {
    oneOpensLinks = can
}

/** The number of the last link. 0 before the first one. */
export const lastLinkNumber = (): number => count

/** False when a second link opened after the link with this number. */
export const isLastLink = (linkNumber: number): boolean => linkNumber === count

/** True when the link of this token is still open, or came to its end. The start link of the app can be read again. */
export const isKnownToken = (token: string): boolean =>
    kept?.token === token || endedTokens.has(token)

/** True when a link with this token opened before, also when another link took its place. */
export const hasOpened = (token: string): boolean => [...tokens.values()].includes(token)

function endToken(linkNumber: number): void {
    const token = tokens.get(linkNumber)
    if (token !== undefined) endedTokens.add(token)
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
