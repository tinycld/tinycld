import type { WebhookSource } from '@tinycld/core/server/webhooks/registry'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const source: WebhookSource = {
    secret: async () => 'a secret',
    deliveryId: () => 'one',
    handle: async () => {},
}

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
        provide('acme-2', source)
        expect(findSource('acme-2')).toBe(source)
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

    test.each(['signatureHeader', 'eventHeader'])('refuses a %s that is no header name', field => {
        for (const header of ['', 'X Acme', 'X-Acme:']) {
            expect(() => provide('acme', { ...source, [field]: header })).toThrow(
                `webhooks: the ${field} of acme is no name of a header`
            )
        }
    })

    // The server takes these two away before a route sees the request, so no delivery could ever pass
    test.each(['Authorization', 'cookie'])('refuses the header %s', header => {
        expect(() => provide('acme', { ...source, signatureHeader: header })).toThrow(
            'no route sees the header'
        )
    })

    test('refuses a source after the load', () => {
        findSource('acme')
        expect(() => provide('acme', source)).toThrow('while the server code loads')
    })
})
