import { usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { expect, test } from 'vitest'

const account = { role: 'member', disabled: false, deleted: false }

test.each(['owner', 'admin', 'member'])('an account with the role %s uses a seat', role => {
    expect(usesSeat({ ...account, role })).toBe(true)
})

test.each([
    ['a guest', { role: 'guest' }],
    ['a disabled account', { disabled: true }],
    ['a deleted account', { deleted: true }],
    // A deleted account has no role
    ['an account with no role', { role: '' }],
    ['an account whose role the reader cannot see', { role: undefined, disabled: undefined }],
])('%s uses no seat', (_name, change) => {
    expect(usesSeat({ ...account, ...change })).toBe(false)
})
