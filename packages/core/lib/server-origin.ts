const ADDRESS = /^(https?):\/\/(\[[0-9a-f:]+\]|[a-z0-9.-]+)(?::(\d{1,5}))?(?:[/?#].*)?$/i
const DEFAULT_PORT: Record<string, number> = { http: 80, https: 443 }

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const IPV4 = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/
// A browser reads a name with such a last part as an IP address, also `127.1` and `0x7f.1`
const ENDS_IN_NUMBER = /(?:^|\.)(?:\d+|0x[0-9a-f]*)$/

const LOOPBACK = /^(?:localhost|\[::1\]|127\.\d+\.\d+\.\d+)$/
// The development machine, as an Android emulator sees it
const EMULATOR_HOST = '10.0.2.2'

/** The one short text of an IPv6 address (RFC 5952), as a browser writes it, or null. */
function ipv6Text(text: string): string | null {
    const [head, tail, ...more] = text.split('::')
    const groupsOf = (part: string | undefined) => (part ? part.split(':') : [])
    const start = groupsOf(head)
    const end = groupsOf(tail)
    const missing = 8 - start.length - end.length
    if (more.length > 0 || (tail === undefined ? missing !== 0 : missing < 1)) return null
    const groups = [...start, ...Array<string>(missing).fill('0'), ...end]
    if (!groups.every(group => /^[0-9a-f]{1,4}$/.test(group))) return null

    const full = groups.map(group => Number.parseInt(group, 16).toString(16)).join(':')
    const [zeros] = [...full.matchAll(/\b0(?::0)+\b/g)].sort((a, b) => b[0].length - a[0].length)
    if (!zeros) return full
    const after = full.slice(zeros.index + zeros[0].length)
    return `${full.slice(0, zeros.index)}::${after}`.replace(/:{3,}/, '::')
}

/** The host in its one spelling, or null when it is no ASCII name and no IP address. */
function hostText(host: string): string | null {
    if (host.startsWith('[')) {
        const address = ipv6Text(host.slice(1, -1))
        return address === null ? null : `[${address}]`
    }
    if (ENDS_IN_NUMBER.test(host)) return IPV4.test(host) ? host : null
    const isName = host.length <= 253 && host.split('.').every(label => DNS_LABEL.test(label))
    return isName ? host : null
}

/**
 * The origin of a server address that a user typed, or null when the text is no address. A bare host name gets
 * `https://`. Two texts for one server give the same origin, and an address with a user name or a password is refused.
 * A name with other letters than ASCII is refused too, because it can look like the name of another server.
 *
 * It does not use `URL`: the one of React Native keeps upper-case letters and the default port, and takes each text.
 */
export function normalizeAddress(input: string): string | null {
    const text = input.trim()
    const hasScheme = /^https?:\/\//i.test(text)
    const [, scheme, name, port] = ADDRESS.exec(hasScheme ? text : `https://${text}`) ?? []
    const host = name ? hostText(name.toLowerCase()) : null
    if (!scheme || host === null) return null
    // `javascript:1` is no server. A name with no dot needs its scheme.
    if (!hasScheme && !/[.[]/.test(host) && host !== 'localhost') return null
    const protocol = scheme.toLowerCase()
    const base = `${protocol}://${host}`
    if (port === undefined || Number(port) === DEFAULT_PORT[protocol]) return base
    return Number(port) > 65535 ? null : `${base}:${Number(port)}`
}

function isReadableOnTheWay(origin: string): boolean {
    if (!origin.startsWith('http:')) return false
    const host = hostOf(origin).replace(/:\d+$/, '')
    const isDebugBuild = typeof __DEV__ !== 'undefined' && __DEV__
    return !LOOPBACK.test(host) && !(isDebugBuild && host === EMULATOR_HOST)
}

/**
 * The origin of an address that the app may save and open. It throws a text for the user when the text is no address,
 * and for plain http to another machine: each one on the way could read the password.
 */
export function requireAddress(input: string): string {
    const origin = normalizeAddress(input)
    if (origin === null) throw new Error('That is not a server address.')
    if (isReadableOnTheWay(origin)) throw new Error('This address needs https.')
    return origin
}

/** As `requireAddress`, but null for an address that the app refuses. */
export function usableAddress(input: string): string | null {
    const origin = normalizeAddress(input)
    return origin === null || isReadableOnTheWay(origin) ? null : origin
}

/** Host and port of an origin, for a label. */
export const hostOf = (origin: string) => origin.replace(/^https?:\/\//, '')
