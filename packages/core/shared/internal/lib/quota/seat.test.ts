import { seatsTaken, usesSeat } from '@tinycld/core/shared/internal/lib/quota/seat'
import { expect, test } from 'vitest'

const account = { role: 'member', disabled: false, deleted: false }

test.each(['owner', 'admin', 'member'])('an account with the role %s uses a seat', role => {
    expect(usesSeat({ ...account, role })).toBe(true)
})

test.each([
    ['a guest', { role: 'guest' }],
    ['a disabled account', { disabled: true }],
    ['a deleted account', { deleted: true }],
    // The server empties the role of a deleted account
    ['a deleted account with no role', { role: '', deleted: true }],
    ['an account whose role the reader cannot see', { role: undefined, disabled: undefined }],
])('%s uses no seat', (_name, change) => {
    expect(usesSeat({ ...account, ...change })).toBe(false)
})

// Only `guest` is free. A new role must not become free because nobody thought of the seats.
test.each([
    'a-new-role',
    '',
    'constructor',
])('a live account with the role "%s", which the app does not know, uses a seat', role => {
    expect(usesSeat({ ...account, role })).toBe(true)
})

test('the count of the server has each role but the guest', () => {
    expect(seatsTaken({})).toBe(0)
    expect(seatsTaken({ owner: 2, admin: 3, member: 5, guest: 7, 'a-new-role': 1 })).toBe(11)
})
