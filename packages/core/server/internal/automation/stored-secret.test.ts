import { withoutText } from '@tinycld/core/server/internal/automation/stored-secret'
import { expect, test } from 'vitest'

const base64 = (text: string) => Buffer.from(text).toString('base64')
const base64url = (text: string) => Buffer.from(text).toString('base64url')

test('no form of the secret stays in a text', () => {
    // It has a space at each end, characters of a regular expression, and `+`, `/` and `=` in its base64
    const secret = ' tóp "key"\'s (v?lue)!~~\u{1F511}>>??? '
    expect(base64(secret)).toMatch(/\+.*\/.*=$/)
    const trimmed = secret.trim()
    for (const [form, text] of Object.entries({
        plain: secret,
        trimmed,
        json: JSON.stringify(secret).slice(1, -1),
        'trimmed json': JSON.stringify(trimmed).slice(1, -1),
        url: encodeURIComponent(secret),
        'trimmed url': encodeURIComponent(trimmed),
        query: new URLSearchParams({ t: secret }).toString().slice(2),
        'trimmed query': new URLSearchParams({ t: trimmed }).toString().slice(2),
        base64: base64(secret),
        'base64 with no padding': base64(secret).replace(/=+$/, ''),
        base64url: base64url(secret),
        'trimmed base64': base64(trimmed),
        'trimmed base64 with no padding': base64(trimmed).replace(/=+$/, ''),
        'trimmed base64url': base64url(trimmed),
    })) {
        expect(withoutText(`<${text}> and <${text}>`, secret), form).toBe(
            '<[secret]> and <[secret]>'
        )
    }
})

test('a short secret does not change the text that takes its place', () => {
    expect(withoutText('no key', 'e')).toBe('no k[secret]y')
})

test('no secret, and one of only spaces, keep the words of the text', () => {
    expect(withoutText('no key', null)).toBe('no key')
    expect(withoutText('no key', '')).toBe('no key')
    expect(withoutText('no key', '  ')).toBe('no key')
})

test('a secret that is no correct Unicode', () => {
    expect(withoutText('a \uD800b c', '\uD800b')).toBe('a [secret] c')
})
