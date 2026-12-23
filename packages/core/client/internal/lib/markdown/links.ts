import type { LinkPressHandler } from '@tinycld/core/client/components/MarkdownRenderer'
import { normalizeAddress } from '@tinycld/core/client/internal/lib/server-origin'
import { openHelpLink } from '@tinycld/core/client/lib/help/open-help'
import { log } from '@tinycld/core/client/lib/logger'
import { getResolvedAddress } from '@tinycld/core/client/lib/server-address'
import { type Href, router } from 'one'
import { Linking } from 'react-native'

type LinkTarget = { page: string } | { url: string } | null

const CONTROL = /\p{Cc}/u
const OUTSIDE = /^(?:https?:\/\/[^\s/?#]|mailto:)/i
const ORIGIN = /^https?:\/\/[^/?#]+/i

/**
 * False for a path that is no page. A second slash, or a backslash, makes it the address of another server. The parser of
 * the Markdown puts a slash before each address with no scheme that it knows: `java script:x` becomes `/java script:x`, and
 * `#top` becomes `/#top`, which would leave the page.
 */
function isPage(path: string): boolean {
    const [first = ''] = path.slice(1).split(/[/?#]/, 1)
    return /^\/(?![/#])[^\\]*$/.test(path) && !first.includes(':')
}

function pathOf(url: string): string {
    const rest = url.replace(ORIGIN, '')
    return rest.startsWith('/') ? rest : `/${rest}`
}

/**
 * Where a link goes: to a page of this app, for an address of `server`, or to an address outside. Null for each other
 * scheme, such as `javascript:`: the text can come from another person.
 */
export function linkTarget(href: string, server: string | null): LinkTarget {
    if (CONTROL.test(href)) return null
    const isOutside = OUTSIDE.test(href)
    const isOurs = isOutside && server !== null && normalizeAddress(href) === server
    if (isOutside && !isOurs) return { url: href }
    const path = isOurs ? pathOf(href) : href
    return isPage(path) ? { page: path } : null
}

/** Opens a link of a Markdown text: a help topic in the help drawer, else as `linkTarget` says. */
export function openLink(href: string, onLinkPress?: LinkPressHandler): void {
    if (onLinkPress?.(href) === true || openHelpLink(href)) return
    const target = linkTarget(href, getResolvedAddress())
    // No line has the address: it is a part of the text of a user
    if (target === null) {
        log.debug('core.markdown.link', 'did not open a link that is no page and no web address')
    } else if ('page' in target) {
        router.push(target.page as Href)
    } else {
        Linking.openURL(target.url).catch(() =>
            log.info('core.markdown.link', 'the device did not open a link')
        )
    }
}
