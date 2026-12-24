import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
    OWN_HEADERS,
    signatureOf,
    signedBytes,
} from '@tinycld/core/server/internal/webhooks/signature'
import { describe, expect, test } from 'vitest'

const root = join(import.meta.dirname, '../../../../..')
const docs = readFileSync(join(root, 'docs/automation.md'), 'utf8')
const help = readFileSync(join(root, 'packages/core/help/rule-webhooks.md'), 'utf8')

// A receiver in another language checks its own code with these values
describe.each([
    ['docs/automation.md', docs],
    ['the help topic', help],
])('the example of a signed post in %s', (_name, text) => {
    const headerOf = (name: string) => new RegExp(`^${name}: (.+)$`, 'm').exec(text)?.[1] ?? ''
    const body = /^\{"collection".+\}$/m.exec(text)?.[0] ?? ''
    const secret = /secret `([^`]+)`/.exec(text)?.[1] ?? ''
    const id = headerOf(OWN_HEADERS.id)
    const time = headerOf(OWN_HEADERS.time)
    const signature = headerOf(OWN_HEADERS.signature)

    test('has the signature that core makes', async () => {
        const bytes = signedBytes({ id, time, event: '' }, new TextEncoder().encode(body))
        expect(JSON.parse(body)).toHaveProperty('rule.name', 'Tell the shop')
        expect(await signatureOf(secret, bytes)).toBe(signature)
        expect(text).toContain(`v1\n${id}\n${time}\n\n${body}`)
    })

    test('has code for a receiver that takes it, and refuses another body, time or secret', async () => {
        const code = /```js\n([\s\S]+?)```/.exec(text)?.[1] ?? ''
        const { isFromTinyCld } = await import(
            /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(code)}`
        )
        // Node gives the names of the headers in small letters
        const headers = Object.fromEntries(
            [
                [OWN_HEADERS.id, id],
                [OWN_HEADERS.time, time],
                [OWN_HEADERS.signature, signature],
            ].map(([name, value]) => [name.toLowerCase(), value])
        )
        const now = Number(time) * 1000
        const bytes = Buffer.from(body)
        expect(isFromTinyCld(headers, bytes, secret, now)).toBe(true)
        expect(isFromTinyCld(headers, Buffer.from(`${body} `), secret, now)).toBe(false)
        expect(isFromTinyCld(headers, bytes, 'another', now)).toBe(false)
        expect(isFromTinyCld(headers, bytes, secret, now + 6 * 60_000)).toBe(false)
        expect(isFromTinyCld({}, bytes, secret, now)).toBe(false)
    })
})
