import { beforeEach, expect, test, vi } from 'vitest'

let provide: typeof import('@tinycld/core/server/terms/registry').provideTerms
let serverTerms: typeof import('@tinycld/core/server/internal/terms/entries').serverTerms

// Each start of the server code has a new list
beforeEach(async () => {
    vi.resetModules()
    ;({ provideTerms: provide } = await import('@tinycld/core/server/terms/registry'))
    ;({ serverTerms } = await import('@tinycld/core/server/internal/terms/entries'))
})

test('gives the version of each package', () => {
    // The module of a package also has the body
    const terms = { version: '2026-11-01', body: 'You agree.' }
    provide('shop', terms)
    provide('stock', { version: '1' })
    expect([...serverTerms()]).toEqual([
        ['shop', '2026-11-01'],
        ['stock', '1'],
    ])
})

test('refuses a second call for the same package', () => {
    provide('shop', { version: '1' })
    expect(() => provide('shop', { version: '2' })).toThrow(
        'terms: the terms of shop are registered'
    )
})

test.each([
    undefined,
    null,
    1,
    '',
    ' 1',
    '1\n',
    '-1',
    'v 1',
    'x'.repeat(51),
])('refuses the version %j', version => {
    expect(() => provide('shop', { version: version as string })).toThrow(
        'terms: the version of shop'
    )
})

test.each(['', 'Shop', 'a b', 'shop/orders'])('refuses the package name %j', name => {
    expect(() => provide(name, { version: '1' })).toThrow('is no name of a package')
})

test('refuses terms after the load', () => {
    serverTerms()
    expect(() => provide('shop', { version: '1' })).toThrow('while the server code loads')
})
