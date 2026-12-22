const ADDRESS = /^(https?):\/\/(\[[0-9a-f:.]+\]|[^\s/?#@\\:[\]%<>"']+)(?::(\d{1,5}))?(?:[/?#].*)?$/i
const DEFAULT_PORT: Record<string, number> = { http: 80, https: 443 }

/**
 * The origin of a server address that a user typed, or null when the text is no address. A bare host name gets
 * `https://`. Two texts for one server give the same origin, and an address with a user name or a password is refused.
 *
 * It does not use `URL`: the one of React Native keeps upper-case letters and the default port, and takes each text.
 */
export function normalizeAddress(input: string): string | null {
    const text = input.trim()
    const [, scheme, host, port] =
        ADDRESS.exec(/^https?:\/\//i.test(text) ? text : `https://${text}`) ?? []
    if (!scheme || !host) return null
    const base = `${scheme}://${host}`.toLowerCase()
    if (port === undefined || Number(port) === DEFAULT_PORT[scheme.toLowerCase()]) return base
    return Number(port) > 65535 ? null : `${base}:${Number(port)}`
}

/** Host and port of an origin, for a label. */
export const hostOf = (origin: string) => origin.replace(/^https?:\/\//, '')
