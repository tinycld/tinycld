import type { ImageUriTransform } from '@tinycld/core/client/components/MarkdownRenderer'
import { normalizeAddress } from '@tinycld/core/client/internal/lib/server-origin'

const CONTROL = /\p{Cc}/u
const WEB = /^https?:/i
// A browser reads a backslash as a slash
const OTHER_HOST = /^[\\/]{2}/
const INLINE = /^(?:data:image\/|blob:)/i

function isOfOtherServer(uri: string, server: string | null): boolean {
    if (CONTROL.test(uri) || OTHER_HOST.test(uri)) return true
    return WEB.test(uri) && (server === null || normalizeAddress(uri) !== server)
}

/**
 * The address that loads for a picture of a text. Null for a picture that must not load: its words then show in its place.
 * The policy of the web page permits only pictures of its own server, and a picture of another one tells that server who
 * reads the text. So the native app does not load it either.
 *
 * `transform` can give an address of each form, such as a file of the app. It does not get the address of another server.
 */
export function imageAddress(
    written: string,
    server: string | null,
    transform?: ImageUriTransform
): string | null {
    // `![x](< https://…>)` keeps its space here, and a browser takes it away. So each check and `transform` get the address
    // that would load.
    const uri = written.trim()
    if (isOfOtherServer(uri, server)) return null
    const address = transform ? transform(uri) : uri
    // The native app has no page that a path could belong to
    if (address.startsWith('/')) return server === null ? null : server + address
    return address !== uri || WEB.test(address) || INLINE.test(address) ? address : null
}

/** An SVG picture needs another component than the others. */
export const isSvgAddress = (uri: string): boolean => /\.svg$/i.test(uri.replace(/[?#].*/, ''))
