import { describe, expect, it } from 'vitest'
import { PII_KEY_PATTERN, removeSecrets, scrub, scrubEvent } from './sentry-scrub'

describe('scrub', () => {
    it('removes top-level PII keys', () => {
        const input = { email: 'a@b.com', status: 500 }
        expect(scrub(input)).toEqual({ email: '[Filtered]', status: 500 })
    })

    it('removes nested PII keys', () => {
        const input = { user: { email: 'a@b.com', id: '1' } }
        expect(scrub(input)).toEqual({ user: { email: '[Filtered]', id: '1' } })
    })

    it('scrubs arrays element-wise', () => {
        const input = { contacts: [{ name: 'x', id: '1' }] }
        expect(scrub(input)).toEqual({ contacts: [{ name: '[Filtered]', id: '1' }] })
    })

    it('scrubs body, subject, filename, phone, address, content, title', () => {
        const input = {
            body: 'x',
            subject: 'x',
            filename: 'x',
            phone: 'x',
            address: 'x',
            content: 'x',
            title: 'x',
            ok: 'keep',
        }
        const out = scrub(input) as Record<string, unknown>
        expect(out.ok).toBe('keep')
        for (const k of ['body', 'subject', 'filename', 'phone', 'address', 'content', 'title']) {
            expect(out[k]).toBe('[Filtered]')
        }
    })

    it('handles null, undefined, primitives, cycles', () => {
        expect(scrub(null)).toBe(null)
        expect(scrub(undefined)).toBe(undefined)
        expect(scrub(42)).toBe(42)
        const a: Record<string, unknown> = {}
        a.self = a
        const out = scrub(a) as Record<string, unknown>
        expect(out.self).toBe('[Circular]')
    })

    it('PII_KEY_PATTERN is case-insensitive', () => {
        expect(PII_KEY_PATTERN.test('Email')).toBe(true)
        expect(PII_KEY_PATTERN.test('USER_EMAIL')).toBe(true)
        expect(PII_KEY_PATTERN.test('orgId')).toBe(false)
    })

    it('scrubs credential keys', () => {
        const input = {
            token: 'abc',
            password: 'p',
            secret: 's',
            authorization: 'Bearer x',
            apiKey: 'k',
            api_key: 'k2',
            s3_key: 'k3',
            ok: 'keep',
        }
        const out = scrub(input) as Record<string, unknown>
        expect(out.ok).toBe('keep')
        for (const k of [
            'token',
            'password',
            'secret',
            'authorization',
            'apiKey',
            'api_key',
            's3_key',
        ]) {
            expect(out[k]).toBe('[Filtered]')
        }
    })

    it('does not over-scrub benign identifier keys', () => {
        const input = { orgId: '1', monkey: 'ook', keyboard: 'qwerty', id: 'x' }
        expect(scrub(input)).toEqual(input)
    })

    it('redacts the token in a [share-session, token] queryKey array', () => {
        expect(scrub(['share-session', 'super-secret-token'])).toEqual([
            'share-session',
            '[Filtered]',
        ])
    })

    it('redacts credential query params in URL string values', () => {
        const input = { url: 'https://api.example.com/x?token=abc123&keep=1' }
        const out = scrub(input) as Record<string, unknown>
        expect(out.url).toBe('https://api.example.com/x?token=[Filtered]&keep=[Filtered]')
    })

    it('redacts a bare ?token= URL passed as a top-level string', () => {
        expect(scrub('/api/session?token=deadbeef')).toBe('/api/session?token=[Filtered]')
    })

    it('takes the fragment with the token out of the address of a link', () => {
        const event = { request: { url: 'https://x.test/a/accept-invite#token=abc' } }
        expect(scrub(event).request.url).toBe('https://x.test/a/accept-invite')
        const page = 'https://x.test/a/reset-password'
        expect(scrub(`${page}#next=1&token=abc&more=2`)).toBe(page)
        // The link of the native app, and a link inside a text
        const link = 'tinycld://a/setup?server=https%3A%2F%2Fx.test'
        expect(scrub(`opened ${link}#token=a.b-c_d, then "${page}#token=x"`)).toBe(
            `opened tinycld://a/setup?server=[Filtered], then "${page}"`
        )
        expect(scrub('/login?next=%2Fa%2Fsetup%23token%3Dabc&keep=1')).toBe(
            '/login?next=[Filtered]&keep=[Filtered]'
        )
        expect(scrub('no page %2Fa%2Fsetup%23token%3Dabc')).toBe('no page %2Fa%2Fsetup')
        expect(scrub(`${page}#section-token`)).toBe(`${page}#section-token`)
    })

    it('removes the session cookie from a header and from a text', () => {
        expect(scrub({ headers: { Cookie: '__Host-fb_refresh=abc' } })).toEqual({
            headers: { Cookie: '[Filtered]' },
        })
        expect(scrub({ cookies: { '__Host-fb_refresh': 'abc' } })).toEqual({
            cookies: '[Filtered]',
        })
        expect(scrub('sent a=1; __Host-fb_refresh=abc.def; b=2')).toBe(
            'sent a=1; __Host-fb_refresh=[Filtered]; b=2'
        )
    })

    it('removes the Authorization header in each form', () => {
        expect(scrub({ headers: { Authorization: 'Bearer abc' } })).toEqual({
            headers: { Authorization: '[Filtered]' },
        })
        expect(scrub([['Authorization', 'Bearer abc']])).toEqual([['Authorization', '[Filtered]']])
        expect(scrub('refused: Authorization: Bearer abc.DEF-1_2~3/4+5==, again')).toBe(
            'refused: Authorization: Bearer [Filtered], again'
        )
    })

    it('removes the signature of a file address', () => {
        const file = 'https://x.test/api/files/01J/thumb/200?exp='
        expect(scrub(`${file}1790000000000&sig=aBc-_9`)).toBe(`${file}[Filtered]&sig=[Filtered]`)
        // The server can answer with an address of the bucket
        const bucket = 'https://s3.test/files/abc?X-Amz-Expires=[Filtered]'
        expect(
            scrub(`${bucket}&X-Amz-Credential=AK%2F1&X-Amz-Security-Token=t&X-Amz-Signature=ff`)
        ).toBe(
            `${bucket}&X-Amz-Credential=[Filtered]&X-Amz-Security-Token=[Filtered]&X-Amz-Signature=[Filtered]`
        )
    })

    it('removes a token that nothing names', () => {
        const kinds = ['rt', 'setup', 'reset', 'verify', 'email', 'invite', 'mfa', 'code', 'pat']
        const prefixes = [...kinds.map(kind => `fb_${kind}_`), 'tc_pat_']
        for (const prefix of prefixes) {
            expect(scrub(`refused ${prefix}0A-b_c9, again`)).toBe(
                `refused ${prefix}[Filtered], again`
            )
        }
        // The access token has no prefix of its own
        expect(scrub('refused eyJhbGciOi.eyJzdWIi_-.c2ln-_x, again')).toBe(
            'refused [Filtered], again'
        )
    })

    it('removes an escaped token, signature and time from an address inside another', () => {
        expect(scrub('at %2Ff%3Ftoken%3Dabc%26embed')).toBe('at %2Ff%3Ftoken%3D[Filtered]%26embed')
        expect(scrub('at %2Ff%3Fexp%3D179%26sig%3DaB-_9')).toBe(
            'at %2Ff%3Fexp%3D[Filtered]%26sig%3D[Filtered]'
        )
        expect(scrub('at %252Ff%253Fsig%253DaB9%2526keep')).toBe(
            'at %252Ff%253Fsig%253D[Filtered]%2526keep'
        )
    })

    it('removes the value of an Authorization header of each scheme from a text', () => {
        expect(scrub('sent Authorization: Basic YWRhOnB3, again')).toBe(
            'sent Authorization: [Filtered], again'
        )
        expect(scrub('sent authorization: YWRhOnB3==')).toBe('sent authorization: [Filtered]')
        expect(scrub('Authorization: Digest username="ada", response="ff"\nHost: x')).toBe(
            'Authorization: [Filtered]\nHost: x'
        )
    })

    it('removes the secrets of JSON in a text', () => {
        const body = JSON.stringify({ token: 'a"b', refreshToken: 'c', password: 'd', id: 'e' })
        const clean = '{"token":"[Filtered]","refreshToken":"[Filtered]","password":"[Filtered]"'
        expect(scrub(`refused ${body}`)).toBe(`refused ${clean},"id":"e"}`)
        // JSON inside a string of other JSON
        expect(scrub(JSON.stringify({ sent: body }))).toBe(
            JSON.stringify({ sent: `${clean},"id":"e"}` })
        )
        // A text that was cut
        expect(scrub('{ "password": "abc')).toBe('{ "password": "[Filtered]')
    })

    it('removes an email address from a text and from an address', () => {
        expect(scrub('no user ada.l+x@mail.example.com here')).toBe('no user [Filtered] here')
        expect(scrub('/a/invite?email=ada@example.com&keep=1')).toBe(
            '/a/invite?email=[Filtered]&keep=[Filtered]'
        )
        expect(scrub('/a/invite?email=ada%40example.com')).toBe('/a/invite?email=[Filtered]')
        // The version of a library in the path of a file
        const path = 'node_modules/.pnpm/react@19.0.0/index.js'
        expect(scrub(path)).toBe(path)
    })

    it('removes the keys of a signature and of a session', () => {
        expect(scrub({ sig: 'a', signature: 'b', session: 'c', sessionId: 'd' })).toEqual({
            sig: '[Filtered]',
            signature: '[Filtered]',
            session: '[Filtered]',
            sessionId: '[Filtered]',
        })
        expect(scrub({ design: 'a', signal: 'b' })).toEqual({ design: 'a', signal: 'b' })
    })

    it('removes the keys of a recovery code and of a one-time code, and keeps an error code', () => {
        const secrets = ['recoveryCode', 'recovery_codes', 'recoveryCodes', 'otp', 'totp']
        for (const key of [...secrets, 'mfaCode', 'mfa_code', 'otpCode']) {
            expect(scrub({ [key]: 'x1' })).toEqual({ [key]: '[Filtered]' })
        }
        const benign = { code: 'not_found', hotpink: 'a', option: 'b' }
        expect(scrub(benign)).toEqual(benign)
    })

    it('removes a recovery code from a text', () => {
        expect(scrub('refused 3-7ZK2M-0QWXY, again')).toBe('refused [Filtered], again')
        expect(scrub('refused 3-7zk2m-0qwxy')).toBe('refused [Filtered]')
        // `U` is not in the alphabet of the codes
        expect(scrub('build 3-7UK2M-0QWXY')).toBe('build 3-7UK2M-0QWXY')
    })

    it('removes a one-time code that a text names', () => {
        expect(scrub('/f?totp=123456&mfaCode=1&recovery_code=2')).toBe(
            '/f?totp=[Filtered]&mfaCode=[Filtered]&recovery_code=[Filtered]'
        )
        expect(scrub('sent {"totp":"123456"}')).toBe('sent {"totp":"[Filtered]"}')
    })

    it('removes a named secret at the start of a text and after a space', () => {
        expect(scrub('token=abc')).toBe('token=[Filtered]')
        expect(scrub('sent otp=123 now')).toBe('sent otp=[Filtered] now')
        const names = ['refreshToken', 'accessToken', 'id_token', 'client_secret', 'otp']
        for (const name of names) {
            expect(scrub(`/f?${name}=abc&keep=1`)).toBe(`/f?${name}=[Filtered]&keep=[Filtered]`)
        }
        expect(scrub('refused code=not_found')).toBe('refused code=not_found')
    })

    it('removes the ticket of a shared file from its address', () => {
        const ticket = 'fb1.eyJwIjoic2hhcmUtZmlsZTp3In0.aB-c_d'
        const path = '/api/widgets/share/file?fileToken='
        for (const address of [path, `https://x.test${path}`]) {
            expect(scrub(`${address}${ticket}`)).toBe(`${address}[Filtered]`)
            expect(scrub(`no image from ${address}${ticket} today`)).toBe(
                `no image from ${address}[Filtered] today`
            )
        }
        expect(scrub({ fileToken: ticket })).toEqual({ fileToken: '[Filtered]' })
    })

    it('removes the token of a share link from the path of its page', () => {
        const token = `${'aB3'.repeat(21)}z`
        const page = 'https://x.test/p/widgets/share/'
        expect(scrub(`${page}${token}?view=1`)).toBe(`${page}[Filtered]?view=[Filtered]`)
        expect(scrub(['widgets.share', token])).toEqual(['widgets.share', '[Filtered]'])
        for (const slash of ['%2F', '%252F']) {
            const address = `/login/${slash}p${slash}share${slash}`
            expect(scrub(`${address}${token}`)).toBe(`${address}[Filtered]`)
        }
        const crumb = {
            category: 'navigation',
            data: { from: `/p/widgets/share/${token}`, to: `/p/widgets/share/${token}/more` },
        }
        const clean = {
            category: 'navigation',
            data: { from: '/p/widgets/share/[Filtered]', to: '/p/widgets/share/[Filtered]/more' },
        }
        expect(scrub(crumb)).toEqual(clean)
        const event = { request: { url: `${page}${token}` }, breadcrumbs: [crumb] }
        expect(scrubEvent(event)).toEqual({
            request: { url: `${page}[Filtered]` },
            breadcrumbs: [clean],
        })
        // A word of another length is another thing
        for (const word of [token.slice(1), `${token}a`]) {
            expect(scrub(`/x/${word}`)).toBe(`/x/${word}`)
        }
    })

    it('removes an escaped email address', () => {
        expect(scrub('to ada%2Bwork%40example.com')).toBe('to [Filtered]')
        expect(scrub('to ada%252Bwork%2540example.com')).toBe('to [Filtered]')
    })

    it('removes a one-time code that is a number, and one with a longer name', () => {
        expect(scrub('sent {"otp":123456,"id":7}')).toBe('sent {"otp":[Filtered],"id":7}')
        expect(scrub('sent {"userOtp": 123456}')).toBe('sent {"userOtp": [Filtered]}')
        const body = JSON.stringify({ otp: 123456, id: 7 })
        expect(scrub(JSON.stringify({ sent: body }))).toBe(
            JSON.stringify({ sent: '{"otp":[Filtered],"id":7}' })
        )
        expect(scrub('/f?userOtp=123456')).toBe('/f?userOtp=[Filtered]')
        for (const key of ['userOtp', 'userOTP', 'userTotp', 'loginOtpCode']) {
            expect(scrub({ [key]: 123456 })).toEqual({ [key]: '[Filtered]' })
        }
        expect(scrub({ hotpink: 1 })).toEqual({ hotpink: 1 })
    })

    it('removes an access token that the cut goes through', () => {
        const token = `eyJhbGciOi.${'x'.repeat(700)}.c2ln`
        // The cut leaves more than 500 characters of the token
        const text = scrub(`${'a '.repeat(4_700)}${token}`)
        expect(text).toMatch(/\[Cut\]$/)
        expect(text).not.toContain('eyJ')
        expect(text).not.toContain('xxx')
    })

    it('removes the value of each param of an address, and keeps its name', () => {
        const clean = '?q=[Filtered]&from=[Filtered]&view=&embed#section-token'
        for (const base of ['https://x.test/a/gizmos', '/a/gizmos', 'gizmos', '']) {
            const address = `${base}?q=private+words&from=Ada%20L&view=&embed#section-token`
            expect(scrub(address)).toBe(`${base}${clean}`)
            expect(scrub(`no answer from ${address} today`)).toBe(
                `no answer from ${base}${clean} today`
            )
        }
        expect(scrub("failed (/a/x?q=it's,(odd)), again")).toBe(
            'failed (/a/x?q=[Filtered])), again'
        )
        expect(scrub('{"path":"/a/x?q=one","id":"e"}')).toBe(
            '{"path":"/a/x?q=[Filtered]","id":"e"}'
        )
        // With no `=`, only a word that can be a name stays
        expect(scrub('/a/x?private%20words&embed')).toBe('/a/x?[Filtered]&embed')
    })

    it('removes the values of an address that is escaped inside another one', () => {
        expect(scrub('/login?next=%2Fa%2Fx%3Fq%3Dprivate&more=2')).toBe(
            '/login?next=[Filtered]&more=[Filtered]'
        )
        expect(scrub('no page %2Fa%2Fx%3Fq%3Dprivate%26embed')).toBe(
            'no page %2Fa%2Fx%3Fq%3D[Filtered]%26embed'
        )
        expect(scrub('/a/%252Fx%253Fq%253Dprivate%2526from%253Dada')).toBe(
            '/a/%252Fx%253Fq%253D[Filtered]%2526from%253D[Filtered]'
        )
    })

    it('removes the values of an address that the cut goes through', () => {
        const text = scrub(`/a/x?q=${'word+'.repeat(3_000)}`)
        expect(text).toBe('/a/x?q=[Filtered][Cut]')
        expect(scrub(text)).toBe(text)
    })

    it('removes the values of the whole address under a key of an address', () => {
        const address = '/a/x?q=private words "here"&from=ada'
        const clean = '/a/x?q=[Filtered]&from=[Filtered]'
        for (const key of ['url', 'from', 'to', 'href', 'Referer', 'referrer', 'http.url']) {
            expect(scrub({ [key]: address })).toEqual({ [key]: clean })
        }
        // Such a key can hold another thing
        expect(scrub({ from: 'why? a=1' })).toEqual({ from: 'why? a=1' })
    })

    it('removes the values of a separate query string in each form', () => {
        for (const key of ['query_string', 'http.query', 'url.query']) {
            for (const mark of ['', '?']) {
                expect(scrub({ [key]: `${mark}q=private words&embed` })).toEqual({
                    [key]: `${mark}q=[Filtered]&embed`,
                })
            }
            expect(scrub({ [key]: { q: 'private', page: 2 } })).toEqual({
                [key]: { q: '[Filtered]', page: '[Filtered]' },
            })
            expect(scrub({ [key]: [['q', 'private'], 'odd'] })).toEqual({
                [key]: [['q', '[Filtered]'], '[Filtered]'],
            })
        }
        const event = { request: { url: '/a/x?q=a', query_string: 'q=a' } }
        expect(scrubEvent(event)).toEqual({
            request: { url: '/a/x?q=[Filtered]', query_string: 'q=[Filtered]' },
        })
    })

    it('removes the values of a `#` part, and keeps its names', () => {
        expect(scrub('/a/x#q=private&embed&from=ada')).toBe(
            '/a/x#q=[Filtered]&embed&from=[Filtered]'
        )
        expect(scrub('/a/x#/list?q=private')).toBe('/a/x#/list?q=[Filtered]')
        expect(scrub('/a/x#q=private?from=ada')).toBe('/a/x#q=[Filtered]?from=[Filtered]')
        expect(scrub({ url: 'x#q=private words' })).toEqual({ url: 'x#q=[Filtered]' })
        expect(scrub('at %2Fa%23q%3Dprivate%26from%3Dada')).toBe(
            'at %2Fa%23q%3D[Filtered]%26from%3D[Filtered]'
        )
        for (const text of ['/a/x#section-token', '/a/x#/list', 'see #5, and a=1']) {
            expect(scrub(text)).toBe(text)
        }
    })

    it('removes the values of a relative address with no `/` at its start', () => {
        for (const base of ['api/x', 'x', 'tinycld:a', 'blob:https://x.test/a']) {
            expect(scrub({ url: `${base}?q=a SEKRET` })).toEqual({ url: `${base}?q=[Filtered]` })
        }
        for (const text of ['why? a=1', 'note: why? a=1', 'no page x? y=2']) {
            expect(scrub({ url: text })).toEqual({ url: text })
        }
    })

    it('keeps the line and the column only in a stack', () => {
        const script = 'https://x.test/index.bundle?platform=ios&dev='
        const clean = 'https://x.test/index.bundle?platform=[Filtered]&dev=[Filtered]'
        const stack = `Error: no\n    at send (${script}true:10:23)\n    at ${script}true:4:5`
        expect(scrub(stack)).toBe(`Error: no\n    at send (${clean}:10:23)\n    at ${clean}:4:5`)
        for (const key of ['filename', 'abs_path']) {
            const event = { exception: { frames: [{ [key]: `${script}true:10:23` }] } }
            expect(scrubEvent(event)).toEqual({
                exception: { frames: [{ [key]: `${clean}:10:23` }] },
            })
        }
        expect(scrub('/a/x?q=10:23')).toBe('/a/x?q=[Filtered]')
        expect(scrub('/a/x?q=word:10:23')).toBe('/a/x?q=[Filtered]')
        expect(scrub('    at /a/x?q=10:23')).toBe('    at /a/x?q=[Filtered]')
    })

    it('removes each value of params with `;` or `&amp;` between them', () => {
        expect(scrub('/a/x?a=one;q=two&amp;from=three')).toBe(
            '/a/x?a=[Filtered];q=[Filtered]&amp;from=[Filtered]'
        )
        // A `;` that is a part of a value
        expect(scrub('/a/x?q=one;private')).toBe('/a/x?q=[Filtered]')
    })

    it('removes a value in other letters, and in an address of each scheme', () => {
        for (const value of ['Прогноз', '秘密', '🙂🙂', 'é%20x']) {
            expect(scrub(`/a/x?q=${value}`)).toBe('/a/x?q=[Filtered]')
            expect(scrub(`/a/x?${value}`)).toBe('/a/x?[Filtered]')
        }
        for (const base of ['exp://192.168.0.2:8081/--/a', 'file:///var/mobile/a.html']) {
            expect(scrub(`opened ${base}?q=private`)).toBe(`opened ${base}?q=[Filtered]`)
        }
    })

    it('keeps a text with `?` or `=` that is no address', () => {
        const texts = [
            'why? a=1',
            'is a == b? no: c=2 & d=3',
            'cannot read x?.y of and/or?maybe',
            'what?no',
            'total=5?',
        ]
        for (const text of texts) expect(scrub(text)).toBe(text)
    })

    it('has patterns that are fast, also with no cut', () => {
        const long = [
            '%23',
            '%3F',
            '%26',
            '%3D',
            '?',
            '&',
            '=',
            '#',
            '/',
            'a?=',
            '? ',
            '%3F%3D%26',
        ].map(part => part.repeat(60_000))
        long.push(`/x?q=${')'.repeat(180_000)}a`, `/x?${'a'.repeat(180_000)}`)
        long.push(`%${'25'.repeat(90_000)}`, `/x?${'&a=b'.repeat(45_000)}`)
        long.push(`/x?a=1${';a'.repeat(90_000)}`, `/x?${';a='.repeat(60_000)}`)
        long.push('#a='.repeat(60_000), `/x#${'a=b?'.repeat(45_000)}`, '%23a%3D'.repeat(30_000))
        long.push(`at ${':1'.repeat(90_000)}`, 'at /x?a=b:1:2\n'.repeat(12_000))
        long.push(`${' '.repeat(180_000)}at`)
        for (const text of long) {
            const started = performance.now()
            removeSecrets(text)
            expect(performance.now() - started, text.slice(0, 20)).toBeLessThan(1_000)
        }
    })

    it('cuts a long text', () => {
        const long = scrub('%23'.repeat(60_000))
        expect(long.length).toBeLessThanOrEqual(10_000)
        expect(long).toMatch(/\[Cut\]$/)
        expect(scrub(long)).toBe(long)
        expect(scrub('a '.repeat(5_000))).toHaveLength(10_000)
        // A secret that the cut goes through
        const email = `${'a '.repeat(4_990)}ada@example.com and more text`
        expect(scrub(email)).not.toContain('ada')
    })

    it('keeps an object that is there two times, and the time of a date', () => {
        const gizmo = { id: 'g1' }
        expect(scrub({ before: gizmo, after: [gizmo] })).toEqual({ before: gizmo, after: [gizmo] })
        const at = new Date(Date.UTC(2027, 0, 2))
        expect(scrub({ at, none: new Date(Number.NaN) })).toEqual({
            at: '2027-01-02T00:00:00.000Z',
            none: 'Invalid Date',
        })
    })

    it('cleans the breadcrumb of a navigation', () => {
        const crumb = {
            category: 'navigation',
            data: { from: '/a/reset-password#token=abc', to: '/a/invite?email=ada@example.com' },
        }
        expect(scrub(crumb)).toEqual({
            category: 'navigation',
            data: { from: '/a/reset-password', to: '/a/invite?email=[Filtered]' },
        })
    })

    it('stops at a depth, also with a cycle in the way', () => {
        interface Node {
            next?: Node
            token: string
        }
        const top: Node = { token: 'abc' }
        let end = top
        for (let depth = 0; depth < 100_000; depth++) {
            end.next = { token: 'abc' }
            end = end.next
        }
        end.next = top
        const text = JSON.stringify(scrub(top))
        expect(text).toContain('[Too deep]')
        expect(text).not.toContain('abc')
        expect(text.length).toBeLessThan(1_000)
    })
})

describe('scrubEvent', () => {
    const frame = { filename: 'https://x.test/assets/index-1.js', function: 'send', lineno: 1 }

    it('keeps what the reports group on: the stack, the library and the browser', () => {
        const event = {
            exception: { values: [{ type: 'TypeError', stacktrace: { frames: [frame] } }] },
            sdk: { name: 'sentry.javascript.react-native', version: '8.34.0' },
            contexts: { browser: { name: 'Firefox', version: '150' } },
            tags: { context: 'gizmos.send' },
        }
        expect(scrubEvent(event)).toEqual(event)
    })

    it('still takes a secret out of the text of the error', () => {
        const value = 'no answer from https://x.test/f?token=abc'
        const event = { exception: { values: [{ type: 'Error', value }] } }
        expect(scrubEvent(event).exception.values[0].value).toBe(
            'no answer from https://x.test/f?token=[Filtered]'
        )
    })

    it('keeps only the id of the user', () => {
        const user = { id: 'u1', email: 'a@b.com', username: 'ada', ip_address: '10.0.0.1' }
        expect(scrubEvent({ user })).toEqual({
            user: {
                id: 'u1',
                email: '[Filtered]',
                username: '[Filtered]',
                ip_address: '[Filtered]',
            },
        })
    })

    it('removes private values from the rest', () => {
        const event = {
            message: 'opened /a/setup#token=abc',
            request: { url: '/a/setup#token=abc', headers: { Authorization: 'Bearer abc' } },
            extra: { email: 'a@b.com', messageId: 'm1' },
            breadcrumbs: [{ category: 'fetch', data: { url: '/f?sig=abc', subject: 'Private' } }],
            contexts: { device: { name: 'Phone of Ada', model: 'iPhone' } },
        }
        expect(scrubEvent(event)).toEqual({
            message: 'opened /a/setup',
            request: { url: '/a/setup', headers: { Authorization: '[Filtered]' } },
            extra: { email: '[Filtered]', messageId: 'm1' },
            breadcrumbs: [
                { category: 'fetch', data: { url: '/f?sig=[Filtered]', subject: '[Filtered]' } },
            ],
            contexts: { device: { name: '[Filtered]', model: 'iPhone' } },
        })
    })
})
