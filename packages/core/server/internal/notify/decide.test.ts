import type { ReadDb } from 'ferrobase:server'
import { decide } from '@tinycld/core/server/internal/notify/decide'
import type { NotificationKind } from '@tinycld/core/server/internal/notify/kinds'
import { expect, test, vi } from 'vitest'

const member = { id: 'u1', role: 'member', disabled: false }
const record = { collection: 'notestub/notes', id: 'n1' }
const selfKind: NotificationKind = {
    type: 'note_shared',
    package: 'notestub',
    access: 'self',
    isMutable: true,
}
const adminKind: NotificationKind = { ...selfKind, access: 'administrators' }
const unmutable: NotificationKind = { ...selfKind, type: 'note_lost', isMutable: false }
const recordKind = (answer: boolean): NotificationKind => ({
    ...selfKind,
    access: 'record',
    canRead: async () => answer,
})
const failingKind: NotificationKind = {
    ...selfKind,
    access: 'record',
    canRead: async () => {
        throw new Error('storage')
    },
}
const off = { note_shared: false }
const db: ReadDb = { get: async () => null, find: async () => [] }
const base = { kind: selfKind, reader: member, preferences: null, record: null, db }

test.each([
    ['a kind for the reader', {}, 'deliver'],
    ['no such kind', { kind: undefined }, 'unknown_kind'],
    ['no reader', { reader: null }, 'no_user'],
    ['a disabled reader', { reader: { ...member, disabled: true } }, 'no_user'],
    ['a member for an administrator kind', { kind: adminKind }, 'hidden'],
    ['an admin', { kind: adminKind, reader: { ...member, role: 'admin' } }, 'deliver'],
    ['an owner', { kind: adminKind, reader: { ...member, role: 'owner' } }, 'deliver'],
    ['a user with no role', { kind: adminKind, reader: { ...member, role: '' } }, 'hidden'],
    ['a record kind with no record', { kind: recordKind(true), record: null }, 'hidden'],
    ['a record that the reader can read', { kind: recordKind(true), record }, 'deliver'],
    ['a record that the reader cannot read', { kind: recordKind(false), record }, 'hidden'],
    [
        'an access that nobody knows',
        {
            kind: { ...selfKind, access: 'all' } as unknown as NotificationKind,
            reader: { ...member, role: 'owner' },
        },
        'hidden',
    ],
    ['a type that is off', { preferences: off }, 'muted'],
    ['a type that is on', { preferences: { note_shared: true } }, 'deliver'],
    ['a type that is not in the preferences', { preferences: { other: false } }, 'deliver'],
    ['preferences that are no object', { preferences: 'x' }, 'deliver'],
    ['a value that is no switch', { preferences: { note_shared: 0 } }, 'deliver'],
    ['a type with no switch', { kind: unmutable, preferences: { note_lost: false } }, 'deliver'],
])('%s', async (_name, change, expected) => {
    expect(await decide({ ...base, ...change })).toBe(expected)
})

// `muted` for a record that the reader cannot read would tell that the record is there
test('the access comes before the preferences', async () => {
    const hidden = { ...base, preferences: off }
    expect(await decide({ ...hidden, kind: recordKind(false), record })).toBe('hidden')
    expect(await decide({ ...hidden, kind: recordKind(true), record: null })).toBe('hidden')
    expect(await decide({ ...hidden, kind: adminKind })).toBe('hidden')
    expect(await decide({ ...hidden, kind: recordKind(true), record })).toBe('muted')
})

test('the owner of the record gets the reader, the record and the database', async () => {
    const canRead = vi.fn(async () => true)
    await decide({ ...base, kind: { ...selfKind, access: 'record', canRead }, record })
    expect(canRead.mock.calls).toEqual([[member, record, db]])
})

test('an error of canRead is not an answer', async () => {
    await expect(decide({ ...base, kind: failingKind, record })).rejects.toThrow('storage')
    await expect(decide({ ...base, kind: failingKind, record, preferences: off })).rejects.toThrow(
        'storage'
    )
})
