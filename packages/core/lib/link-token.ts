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
const listeners = new Set<() => void>()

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
        return new URLSearchParams(search).get('server')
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

/** Keeps the token of the link that opened the app, in place of the last one. Gives the number of the link. */
export function keepLink(link: TokenLink | null): number {
    kept = link
    count += 1
    for (const listener of [...listeners]) listener()
    return count
}

/** False when a second link opened after the link with this number. */
export const isLastLink = (linkNumber: number): boolean => linkNumber === count

/**
 * The end of a form that a link opened. It forgets the token and gives true. It gives false when a second link opened
 * while the form was sent: the token is then of that link, and its page must stay on the screen.
 */
export function finishLink(linkNumber: number): boolean {
    if (!isLastLink(linkNumber)) return false
    forgetLinkToken()
    return true
}

/** The link that opened `page`, or null. A reload of a web page forgets it. */
export const keptLink = (page: LinkPage): TokenLink | null => (kept?.page === page ? kept : null)

/** For the end of the last link. An open page keeps its own copy of the token, so no listener runs. */
export function forgetLinkToken(): void {
    kept = null
}

function subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

const readCount = () => count

/** The number of the last link. It changes when a second link opens the native app while its page is on the screen. */
export const useLinkNumber = () => useSyncExternalStore(subscribe, readCount, readCount)
