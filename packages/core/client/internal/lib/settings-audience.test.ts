import { audienceOf, mayOpen } from '@tinycld/core/client/internal/lib/settings-audience'
import { describe, expect, test } from 'vitest'

describe('audienceOf', () => {
    test('the prefix of the id gives the audience', () => {
        const ids = ['account-github', 'general', 'system-provider', 'accounting', 'systems']
        expect(ids.map(audienceOf)).toEqual([
            'account',
            'organization',
            'system',
            'organization',
            'organization',
        ])
    })
})

describe('mayOpen', () => {
    const roles = ['owner', 'admin', 'member', 'guest', null] as const

    test.each([
        ['account', [true, true, true, true, true]],
        ['organization', [true, true, false, false, false]],
        ['system', [true, false, false, false, false]],
    ] as const)('a screen of the audience %s', (audience, open) => {
        expect(roles.map(role => mayOpen(audience, role))).toEqual(open)
    })
})
