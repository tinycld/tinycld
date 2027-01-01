import { loopHeader } from '@tinycld/core/server/internal/automation/loop-header'
import { describe, expect, test } from 'vitest'

describe('loopHeader', () => {
    test.each([
        ['https://app.example.test/', 'app.example.test'],
        ['http://192.0.2.1:8080/', '192.0.2.1:8080'],
        ['http://[2001:db8::1]:8080/', '[2001:db8::1]:8080'],
        // The public URL has an IDN host in this ASCII form
        ['https://xn--bcher-kva.example.test/', 'xn--bcher-kva.example.test'],
        // A server that runs has a public URL, so no test server can show this one
        [null, 'unknown'],
        // `mail.send` refuses a longer value, and with it the mail
        [`http://${'a'.repeat(260)}.test/`, 'unknown'],
    ])('of %s', (url, value) => {
        expect(loopHeader(url)).toEqual({ name: 'X-TinyCld-Loop', value })
    })
})
