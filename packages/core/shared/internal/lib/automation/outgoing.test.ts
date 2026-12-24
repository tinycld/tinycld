import {
    emailAddress,
    pageLink,
    webhookAddress,
} from '@tinycld/core/shared/internal/lib/automation/outgoing'
import { MAX_PATH } from '@tinycld/core/shared/internal/lib/notify/safe-path'
import type { z } from '@tinycld/core/shared/internal/lib/zod-config'
import { describe, expect, test } from 'vitest'

const accepts = (schema: z.ZodType<string>, value: string) => schema.safeParse(value).success

describe('emailAddress', () => {
    test('takes one address, and gives it with no space around it', () => {
        expect(emailAddress.parse(' ada@example.test ')).toBe('ada@example.test')
        expect(accepts(emailAddress, "o'hara+news@mail.example.test")).toBe(true)
    })

    test.each([
        ['nothing', ''],
        ['no address', 'ada'],
        ['two with a comma', 'a@x.test, b@x.test'],
        ['two with a semicolon', 'a@x.test;b@x.test'],
        ['two with a space', 'a@x.test b@x.test'],
        ['a line end', 'a@x.test\r\nBcc: b@x.test'],
        ['a line end after it', 'a@x.test\n'],
        ['a line end before it', '\na@x.test'],
        ['another line end', 'a@x.test\u2028'],
        ['a name', 'Ada <a@x.test>'],
        ['angle brackets', '<a@x.test>'],
        ['a letter that is not ASCII', 'ä@x.test'],
        ['too long', `${'a'.repeat(250)}@x.test`],
    ])('refuses %s', (_name, value) => {
        expect(accepts(emailAddress, value)).toBe(false)
    })
})

describe('pageLink', () => {
    test.each([
        '',
        '/a/settings',
        ' /a/settings ',
        '/a/{{name}}',
        '/a/x?next=%25{{name}}',
        `/a/${'x'.repeat(MAX_PATH - 3)}{{name}}`,
    ])('takes %j', value => {
        expect(accepts(pageLink, value)).toBe(true)
    })

    test.each([
        ['another site', 'https://example.test/a/'],
        ['a page that a value chooses', '/{{name}}'],
        ['a way out of the pages', '/a/../api'],
        ['a % before a placeholder', '/a/%{{name}}'],
        ['a link that is too long', `/a/${'x'.repeat(MAX_PATH)}`],
    ])('refuses %s', (_name, value) => {
        expect(accepts(pageLink, value)).toBe(false)
    })
})

describe('webhookAddress', () => {
    test.each([
        'https://example.test',
        ' https://example.test ',
        'http://example.test:8080/hook?a=1#b',
        'https://example.test/{{name}}',
        'https://example.test?name={{name}}',
        'https://example.test/a/{{fields.name}}/b?c={{ name }}',
        'https://[2001:db8::1]:8443/x',
        'HTTPS://example.test/',
        'https://example.test/%2E%c3%BC/%25{{name}}',
    ])('takes %s', value => {
        expect(accepts(webhookAddress, value)).toBe(true)
    })

    test.each([
        ['nothing', ''],
        ['no scheme', 'example.test/x'],
        ['another scheme', 'ftp://example.test/x'],
        ['a scheme that runs code', 'javascript:alert(1)'],
        ['no host', 'https:///x'],
        ['a user', 'https://ada@example.test/x'],
        ['a user and a password', 'https://ada:pw@example.test/x'],
        ['a placeholder as the address', '{{name}}'],
        ['a placeholder as the scheme', '{{name}}://example.test/'],
        ['a placeholder as the host', 'https://{{name}}/x'],
        ['a placeholder in the host', 'https://{{name}}.example.test/x'],
        ['a placeholder that continues the host', 'https://example.test{{name}}'],
        ['a placeholder as the port', 'https://example.test:{{name}}/x'],
        ['a backslash, which ends the host in a browser', 'https://example.test\\@other.test/'],
        ['a line end in the host', 'https://example\n.test/'],
        ['a port that is none', 'https://example.test:99999/'],
        ['a host that is none', 'https://a%2Fb/'],
        ['a % before a placeholder', 'https://example.test/%{{name}}'],
        ['a % and one digit before a placeholder', 'https://example.test/%2{{name}}'],
        ['a % at the end', 'https://example.test/?a=50%'],
        ['a % before other letters', 'https://example.test/%zz'],
    ])('refuses %s', (_name, value) => {
        expect(accepts(webhookAddress, value)).toBe(false)
    })

    test('a value in the path or the query never changes the host', () => {
        const values = [
            '@evil.test',
            '//evil.test/',
            '\\\\evil.test',
            '\n@evil.test',
            '../..',
            ':1',
        ]
        for (const template of ['https://example.test/{{v}}', 'https://example.test?{{v}}']) {
            const address = webhookAddress.parse(template)
            for (const value of values) {
                expect(new URL(address.replace('{{v}}', value)).host).toBe('example.test')
            }
        }
    })
})
