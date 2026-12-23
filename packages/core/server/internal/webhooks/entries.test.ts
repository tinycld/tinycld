import type { WebhookSource } from '@tinycld/core/server/webhooks/registry'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const source: WebhookSource = {
    secret: async () => 'a secret',
    handle: async () => {},
}
const external = { signatureHeader: 'X-Acme-Signature', deliveryId: () => 'one' }

let provide: typeof import('@tinycld/core/server/webhooks/registry').provideWebhookSource
let findSource: typeof import('@tinycld/core/server/internal/webhooks/entries').findSource

// Each start of the server code has a new list
beforeEach(async () => {
    vi.resetModules()
    ;({ provideWebhookSource: provide } = await import('@tinycld/core/server/webhooks/registry'))
    ;({ findSource } = await import('@tinycld/core/server/internal/webhooks/entries'))
})

describe('provideWebhookSource', () => {
    test('gives a source by its name', () => {
        const ofSender = { ...source, external }
        provide('acme-2', source)
        provide('acme-3', ofSender)
        expect(findSource('acme-2')).toBe(source)
        expect(findSource('acme-3')).toBe(ofSender)
        expect(findSource('acme')).toBeUndefined()
        expect(findSource('toString')).toBeUndefined()
    })

    test('refuses a second source with the same name', () => {
        provide('acme', source)
        expect(() => provide('acme', source)).toThrow('webhooks: the source acme is registered')
    })

    test.each(['', 'a b', 'a/b', 'a:b', 'ü', 'acme\n', '..'])('refuses the name %j', name => {
        expect(() => provide(name, source)).toThrow('only letters, digits and "-"')
    })

    // Such a source would wait for our own format, and refuse each delivery of its sender
    test('refuses a part of `external` that is not in it', () => {
        const refusal = (field: string) => `webhooks: the ${field} of acme must be in 'external'`
        // @ts-expect-error: the type refuses it too
        expect(() => provide('acme', { ...source, signatureHeader: 'X-A' })).toThrow(
            refusal('signatureHeader')
        )
        // @ts-expect-error: the type refuses it too
        expect(() => provide('acme', { ...source, external, eventHeader: 'X-A' })).toThrow(
            refusal('eventHeader')
        )
        // @ts-expect-error: the type refuses it too
        expect(() => provide('acme', { ...source, deliveryId: () => 'one' })).toThrow(
            refusal('deliveryId')
        )
    })

    test('refuses an `external` that is not complete', () => {
        const { signatureHeader, deliveryId } = external
        // @ts-expect-error: the type refuses it too
        expect(() => provide('acme', { ...source, external: { deliveryId } })).toThrow(
            'webhooks: the signatureHeader of acme is no name of a header'
        )
        // @ts-expect-error: the type refuses it too
        expect(() => provide('acme', { ...source, external: { signatureHeader } })).toThrow(
            'webhooks: the deliveryId of acme is no function'
        )
    })

    test.each(['signatureHeader', 'eventHeader'])('refuses a %s that is no header name', field => {
        for (const header of ['', 'X Acme', 'X-Acme:']) {
            const wrong = { ...external, [field]: header }
            expect(() => provide('acme', { ...source, external: wrong })).toThrow(
                `webhooks: the ${field} of acme is no name of a header`
            )
        }
    })

    // The server takes these two away before a route sees the request, so no delivery could ever pass
    test.each(['Authorization', 'cookie'])('refuses the header %s', header => {
        const wrong = { ...external, signatureHeader: header }
        expect(() => provide('acme', { ...source, external: wrong })).toThrow(
            'no route sees the header'
        )
    })

    test('refuses a source after the load', () => {
        findSource('acme')
        expect(() => provide('acme', source)).toThrow('while the server code loads')
    })
})
