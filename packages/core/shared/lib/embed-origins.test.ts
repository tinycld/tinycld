import { describe, expect, it } from 'vitest'
import { embedOriginProblem, embedOriginsSchema, MAX_EMBED_ORIGINS } from './embed-origins'

const label63 = 'a'.repeat(63)

// Ferrobase takes `http(s)://host[:port]` of at most 300 bytes, and one other entry closes the form on each site
describe('an origin that Ferrobase refuses', () => {
    it.each([
        ['https://a.example/path', 'origin only'],
        ['https://a.example//', 'origin only'],
        ['https://a.example?x=1', 'origin only'],
        ['https://a.example#top', 'origin only'],
        ['https://user@a.example', 'origin only'],
        ['https://a.example\\x', 'origin only'],
        ['https://*.example', 'wildcard'],
        ['https://[::1]', 'IPv6'],
        ['https://[::1]:8080', 'IPv6'],
        ['https://', 'missing a host'],
        ['https://:8080', 'missing a host'],
        ['https://a.example:65536', 'port'],
        ['https://a.example:0', 'port'],
        ['https://a.example:080', 'port'],
        ['https://a.example:', 'port'],
        ['https://a.example:80:90', 'port'],
        ['https://a..example', 'not a valid host name'],
        ['https://a.example.', 'not a valid host name'],
        ['https://-a.example', 'not a valid host name'],
        ['https://a-.example', 'not a valid host name'],
        ['https://a_b.example', 'not a valid host name'],
        ['https://a%41.example', 'not a valid host name'],
        [`https://${label63}a.example`, 'not a valid host name'],
        [`https://${`${label63}.`.repeat(3)}${label63}`, 'not a valid host name'],
        ['https://bücher.example', 'xn--'],
        // The Kelvin sign is `k` in lower case
        ['https://\u212A.example', 'xn--'],
        [`https://${'a'.repeat(293)}`, 'too long'],
        ['https://a.example\u0000', 'unsupported character'],
        ['https://a .example', 'unsupported character'],
    ])('rejects %j', (raw, message) => {
        expect(embedOriginProblem(raw)).toContain(message)
        expect(embedOriginsSchema.safeParse(raw.replace(/\s/g, ',')).success).toBe(false)
    })

    it('counts the 301 bytes of a text', () => {
        const raw = `https://${'a'.repeat(293)}`
        expect(raw).toHaveLength(301)
        // A long text does not fill the message
        expect(embedOriginProblem(raw)?.length).toBeLessThan(150)
    })

    it.each([
        'http://localhost:4200',
        'http://192.0.2.7:65535',
        'https://xn--bcher-kva.example',
        `https://${label63}.example`,
    ])('accepts %s', raw => {
        expect(embedOriginProblem(raw)).toBeNull()
    })
})

describe('the text of a refusal', () => {
    it.each([
        'a.example',
        'http:/a.example',
        '//a.example',
    ])('gives a fixed example for %s', raw => {
        expect(embedOriginProblem(raw)).toBe(
            `"${raw}" must include a scheme, e.g. https://example.com`
        )
    })

    it('does not repeat a long text in full', () => {
        expect(embedOriginProblem('a'.repeat(200))?.length).toBeLessThan(150)
    })

    it('names a leading zero of a port', () => {
        expect(embedOriginProblem('https://a.example:080')).toContain('with no leading zero')
        expect(embedOriginProblem('https://a.example:0')).not.toContain('leading zero')
        expect(embedOriginProblem('https://a.example:65536')).not.toContain('leading zero')
    })
})

describe('the stored list', () => {
    it('is lower case, with no slash at the end, one space and each origin one time', () => {
        const raw = ' HTTPS://A.Example/\n https://b.example:8443  https://a.example '
        expect(embedOriginsSchema.parse(raw)).toBe('https://a.example https://b.example:8443')
        expect(embedOriginsSchema.parse(' \n ')).toBe('')
    })
})

describe('embed origins', () => {
    it('accepts an empty list and valid origins', () => {
        expect(embedOriginsSchema.safeParse('').success).toBe(true)
        expect(
            embedOriginsSchema.safeParse('https://a.example http://b.example:8080').success
        ).toBe(true)
    })

    it.each([
        ['a.example', 'must include a scheme'],
        ['ftp://a.example', 'must use http or https'],
        ['https://a.example/x', 'origin only'],
        ['https://*.a.example', 'wildcard'],
        ['https://a.example;x', 'unsupported character'],
    ])('rejects %s', (raw, message) => {
        expect(embedOriginProblem(raw)).toContain(message)
    })

    it('rejects more than ten', () => {
        const many = Array.from({ length: 11 }, (_, i) => `https://h${i}.example`).join(' ')
        expect(embedOriginsSchema.safeParse(many).success).toBe(false)
    })
})

// The cases boards relied on before it moved to this parser.
describe('embedOriginProblem, as boards used it', () => {
    it('accepts an origin, with or without a trailing slash or a port', () => {
        expect(embedOriginProblem('https://example.com')).toBeNull()
        expect(embedOriginProblem('https://example.com/')).toBeNull()
        expect(embedOriginProblem('http://localhost:3000')).toBeNull()
    })

    it('names each refusal the way the server does', () => {
        expect(embedOriginProblem('example.com')).toContain('must include a scheme')
        expect(embedOriginProblem('ftp://example.com')).toContain('must use http or https')
        expect(embedOriginProblem('https://')).toContain('missing a host')
        expect(embedOriginProblem('https://example.com/page')).toContain('origin only')
        expect(embedOriginProblem('https://user@example.com')).toContain('origin only')
        expect(embedOriginProblem('https://example.com?x=1')).toContain('origin only')
        expect(embedOriginProblem('https://*.example.com')).toContain('wildcard')
        expect(embedOriginProblem("https://example.com;'")).toContain('unsupported character')
    })
})

describe('embedOriginsSchema, as boards used it', () => {
    const firstMessage = (raw: string) =>
        embedOriginsSchema.safeParse(raw).error?.issues[0]?.message

    it('allows an empty or blank list', () => {
        expect(embedOriginsSchema.safeParse('').success).toBe(true)
        expect(embedOriginsSchema.safeParse('  ').success).toBe(true)
    })

    it('accepts several origins separated by spaces or newlines', () => {
        expect(
            embedOriginsSchema.safeParse('https://a.example.com\nhttps://b.example.com').success
        ).toBe(true)
    })

    it('reports the first bad origin', () => {
        expect(firstMessage('https://ok.example.com example.com')).toContain(
            '"example.com" must include a scheme'
        )
    })

    it('caps the number of origins', () => {
        const many = Array.from(
            { length: MAX_EMBED_ORIGINS + 1 },
            (_, i) => `https://s${i}.example.com`
        )
        expect(firstMessage(many.join(' '))).toBe(`At most ${MAX_EMBED_ORIGINS} websites`)
    })
})
