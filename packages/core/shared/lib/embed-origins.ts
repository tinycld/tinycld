import { z } from 'zod'

export const MAX_EMBED_ORIGINS = 10

// The origin parser of Ferrobase is the rule here. It drops the whole list of a page for one bad entry, so an entry
// that it refuses would close the page on each site of the list.
const MAX_ORIGIN_LENGTH = 300
const MAX_HOST_LENGTH = 253
const HOST_LABEL = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/
const PORT = /^[1-9]\d{0,4}$/

const isControlOrSpace = (char: string) => char <= ' ' || char === '\u007f'

// A message must not repeat a long text in full
const quoted = (raw: string) => (raw.length > 60 ? `"${raw.slice(0, 60)}…"` : `"${raw}"`)

function hostProblem(authority: string): string | null {
    if (/[/?#@\\]/.test(authority)) return 'must be an origin only, with no path or credentials'
    if (authority.includes('*')) return 'may not use a wildcard'
    if (authority.includes('[')) return 'may not use an IPv6 address. Use a host name'
    const [host = '', ...ports] = authority.split(':')
    if (host === '') return 'is missing a host'
    const [port] = ports
    if (ports.length > 1 || (port !== undefined && !(PORT.test(port) && Number(port) <= 65535))) {
        const zero = port !== undefined && /^0\d/.test(port) ? ', with no leading zero' : ''
        return `must have a port from 1 to 65535${zero}, or none`
    }
    // Before the test of the labels, to say what to type. Ferrobase takes no letter outside ASCII
    if (/[^!-~]/.test(host)) return 'has a letter that is not ASCII. Type the name in its xn-- form'
    const isName =
        host.length <= MAX_HOST_LENGTH && host.split('.').every(label => HOST_LABEL.test(label))
    return isName ? null : 'is not a valid host name'
}

/** Why one origin cannot frame a page, or null when it can. */
export function embedOriginProblem(raw: string): string | null {
    const name = quoted(raw)
    if (raw.length > MAX_ORIGIN_LENGTH) return `${name} is too long`
    const schemeEnd = raw.indexOf('://')
    if (schemeEnd === -1) return `${name} must include a scheme, e.g. https://example.com`
    if (/[;,'"]/.test(raw) || [...raw].some(isControlOrSpace)) {
        return `${name} contains an unsupported character`
    }
    if (!/^https?$/i.test(raw.slice(0, schemeEnd))) return `${name} must use http or https`
    const authority = raw.slice(schemeEnd + 3).replace(/\/$/, '')
    if (authority === '') return `${name} is missing a host`
    const problem = hostProblem(authority)
    return problem === null ? null : `${name} ${problem}`
}

const originsOf = (raw: string) => raw.split(/\s+/).filter(Boolean)

// Only for an origin with no problem, which is ASCII
const normalized = (origin: string) => origin.toLowerCase().replace(/\/$/, '')

/**
 * A space or newline separated list of origins; empty means any website. It gives the list as it is stored: lower case,
 * no slash at the end, one space between two, and each origin one time.
 */
export const embedOriginsSchema = z
    .string()
    .max(2000, 'At most 2000 characters')
    .superRefine((raw, ctx) => {
        const origins = originsOf(raw)
        if (origins.length > MAX_EMBED_ORIGINS) {
            ctx.addIssue({ code: 'custom', message: `At most ${MAX_EMBED_ORIGINS} websites` })
            return
        }
        for (const origin of origins) {
            const problem = embedOriginProblem(origin)
            if (problem) {
                ctx.addIssue({ code: 'custom', message: problem })
                return
            }
        }
    })
    .transform(raw => [...new Set(originsOf(raw).map(normalized))].join(' '))
