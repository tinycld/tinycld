import { gateOf } from '@tinycld/core/client/internal/lib/closed-packages'
import { describe, expect, test } from 'vitest'

const OPEN = {
    hidden: new Set<string>(),
    hiddenReady: true,
    access: 'full' as const,
    pendingTerms: new Set<string>(),
    termsReady: true,
    declaresTerms: false,
    takesShares: false,
}
const SHOP = new Set(['shop'])

describe('gateOf', () => {
    test.each([
        ['waits for the hidden apps', { hiddenReady: false }, 'loading'],
        ['waits also for a name that is hidden', { hiddenReady: false, hidden: SHOP }, 'loading'],
        ['closes a hidden app', { hidden: SHOP }, 'hidden'],
        ['lets another app open', { hidden: new Set(['stock']) }, 'open'],
        [
            'says that an app is hidden before it asks for terms',
            { hidden: SHOP, pendingTerms: SHOP, declaresTerms: true },
            'hidden',
        ],
        [
            'does not wait for the terms of a hidden app',
            { hidden: SHOP, termsReady: false, declaresTerms: true },
            'hidden',
        ],
        ['waits for declared terms', { termsReady: false, declaresTerms: true }, 'loading'],
        ['opens an app with no terms before the terms are known', { termsReady: false }, 'open'],
        ['closes for terms', { pendingTerms: SHOP, declaresTerms: true }, 'terms'],
        ['opens after the terms', { declaresTerms: true }, 'open'],
        ['waits for the access of the user', { access: null }, 'loading'],
        ['says that an app is hidden before the access', { access: null, hidden: SHOP }, 'hidden'],
        ['closes an app for a user with no access', { access: 'none' as const }, 'denied'],
        ['opens an app for a user who only reads', { access: 'readonly' as const }, 'open'],
        [
            'opens an app with shares for a guest with no row',
            { access: 'shared' as const, takesShares: true },
            'open',
        ],
        [
            'closes an app with no shares for a guest with no row',
            { access: 'shared' as const },
            'denied',
        ],
        [
            'closes an app with shares for a user with no access',
            { access: 'none' as const, takesShares: true },
            'denied',
        ],
        [
            'asks a guest with no row to wait for the terms',
            {
                access: 'shared' as const,
                takesShares: true,
                pendingTerms: SHOP,
                declaresTerms: true,
            },
            'terms',
        ],
        [
            'does not ask a user with no access to wait for the terms',
            { access: 'none' as const, pendingTerms: SHOP, declaresTerms: true },
            'denied',
        ],
    ])('%s', (_, change, gate) => {
        expect(gateOf('shop', { ...OPEN, ...change })).toBe(gate)
    })

    // Its settings and its help are the way back
    test('never closes core', () => {
        const hidden = new Set(['core'])
        expect(gateOf('core', { ...OPEN, hidden, hiddenReady: false })).toBe('open')
    })
})
