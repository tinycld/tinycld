import type { ClassificationSource } from '@tinycld/core/server/classifier'
import { beforeEach, describe, expect, test, vi } from 'vitest'

const source: ClassificationSource = {
    evidence: async () => [],
    onResult: async () => {},
}

let provide: typeof import('@tinycld/core/server/classifier').provideClassification
let findSource: typeof import('@tinycld/core/server/internal/classifier/entries').findSource

// Each start of the server code has a new list
beforeEach(async () => {
    vi.resetModules()
    ;({ provideClassification: provide } = await import('@tinycld/core/server/classifier'))
    ;({ findSource } = await import('@tinycld/core/server/internal/classifier/entries'))
})

describe('provideClassification', () => {
    test('gives a source by the name of the package', () => {
        provide('widgets', source)
        expect(findSource('widgets')).toBe(source)
        expect(findSource('gadgets')).toBeUndefined()
        expect(findSource('toString')).toBeUndefined()
    })

    test('refuses a second source of one package', () => {
        provide('widgets', source)
        expect(() => provide('widgets', source)).toThrow('classifier: widgets gave its source')
    })

    test.each([
        '',
        'a b',
        'widgets/parts',
        'Widgets',
        '1a',
        'a\n',
        'a'.repeat(33),
    ])('refuses the name %j', name => {
        expect(() => provide(name, source)).toThrow('is no name of a package')
    })

    test.each(['evidence', 'onResult', 'options'])('refuses a %s that is no function', field => {
        const wrong = { ...source, [field]: 'a text' }
        expect(() => provide('widgets', wrong)).toThrow(
            `classifier: the ${field} of widgets is no function`
        )
    })

    test('refuses a source with no function for the result', () => {
        const { evidence } = source
        // @ts-expect-error: the type refuses it too
        expect(() => provide('widgets', { evidence })).toThrow('onResult')
    })

    test('refuses a source after the load', () => {
        findSource('widgets')
        expect(() => provide('widgets', source)).toThrow('while the server code loads')
    })
})
