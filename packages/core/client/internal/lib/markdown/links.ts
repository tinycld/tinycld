import { tokenFromLocation } from '@ferrobase/client/auth'
import type { LinkPressHandler } from '@tinycld/core/client/components/MarkdownRenderer'
import { normalizeAddress } from '@tinycld/core/client/internal/lib/server-origin'
import { openHelpLink } from '@tinycld/core/client/lib/help/open-help'
import { log } from '@tinycld/core/client/lib/logger'
import { openPage } from '@tinycld/core/client/lib/open-page'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import type { Href } from 'one'
import { Linking } from 'react-native'

type LinkTarget = { page: string } | { url: string } | null

const CONTROL = /\p{Cc}/u
const OUTSIDE = /^(?:https?:\/\/[^\s/?#]|mailto:)/i
const ORIGIN = /^https?:\/\/[^/?#]+/i

/**
 * False for a text that is no path of a server. A second slash, or a backslash, makes it the address of another server.
 * The parser of the Markdown puts a slash before each address with no scheme that it knows: `java script:x` becomes
 * `/java script:x`, and ` //example.org` becomes `/ //example.org`. So a space after the first slash names no page.
 */
function isPath(path: string): boolean {
    const [first = ''] = path.slice(1).split(/[/?#]/, 1)
    return /^\/(?![/\s])[^\\]*$/.test(path) && !first.includes(':')
}

function pathOf(url: string): string {
    const rest = url.replace(ORIGIN, '')
    return rest.startsWith('/') ? rest : `/${rest}`
}

/** True for a hash with a token, and for one that nobody can read: React Native throws for a `%` that is no escape. */
function mayHoldToken(hash: string): boolean {
    if (hash === '') return false
    try {
        return tokenFromLocation(hash) !== null
    } catch {
        return true
    }
}

/** An address that One must not get: it has no page for a file, and it would keep a token in its state. */
function isForServer(path: string): boolean {
    const [place = '', ...afterHash] = path.split('#')
    return /^\/api(?:[/?]|$)/.test(place) || mayHoldToken(afterHash.join('#'))
}

/**
 * Where a link goes: to a page of this app, for an address of `server`, or to an address outside. A file of `server` and
 * a link with a token open outside too. Null for each other scheme, such as `javascript:`: the text can come from another
 * person.
 */
export function linkTarget(href: string, server: string | null): LinkTarget {
    if (CONTROL.test(href)) return null
    const isOutside = OUTSIDE.test(href)
    const isOurs = isOutside && server !== null && normalizeAddress(href) === server
    if (isOutside && !isOurs) return { url: href }
    const path = isOurs ? pathOf(href) : href
    if (!isPath(path)) return null
    if (isForServer(path)) return server === null ? null : { url: server + path }
    // The parser makes `/#top` of `#top`, which would leave the page
    return path.startsWith('/#') ? null : { page: path }
}

/** Opens a link of a Markdown text: a help topic in the help drawer, else as `linkTarget` says. */
export function openLink(href: string, onLinkPress?: LinkPressHandler): void {
    if (onLinkPress?.(href) === true || openHelpLink(href)) return
    const target = linkTarget(href, getResolvedAddress())
    // No line has the address: it is a part of the text of a user
    if (target === null) {
        log.debug('core.markdown.link', 'did not open a link that is no page and no web address')
    } else if ('page' in target) {
        openPage(target.page as Href)
    } else {
        openOutside(target.url)
    }
}

const openOutside = (url: string): void => {
    Linking.openURL(url).catch(() =>
        log.info('core.markdown.link', 'the device did not open a link')
    )
}

/**
 * A handler of a link press for a text that must not move the user in the app, such as the terms of a package. Each web
 * address opens outside, also a page of this server. A help topic and each other scheme do nothing.
 */
export function openLinkOutside(href: string): true {
    const server = getResolvedAddress()
    const target = linkTarget(href, server)
    if (target !== null && 'url' in target) openOutside(target.url)
    else if (target !== null && server !== null) openOutside(server + target.page)
    else log.debug('core.markdown.link', 'did not open a link that is no web address')
    return true
}
