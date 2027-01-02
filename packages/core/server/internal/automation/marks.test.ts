// The marks of rule writes when `kv` has more of them than one hook can hold: the marks of `users` stay for days.

import { marksOf } from '@tinycld/core/server/internal/automation/on-changes'
import { expect, test, vi } from 'vitest'

const mark = { ruleId: 'rule', depth: 1, owner: 'ada' }

/** A `kv` whose list has more pages than the reads that the records share, and the keys of `stored`. */
function fullKv(stored: readonly string[]) {
    const page = Object.assign(
        Array.from({ length: 1000 }, (_, index) => ({
            key: `chain:widgets/items:other${index}:1`,
            value: mark,
        })),
        { more: true, cursor: 'next' }
    )
    return {
        list: vi.fn(async () => page),
        get: vi.fn(async (key: string) => (stored.includes(key) ? mark : null)),
    }
}

test('reads the mark of each record by its key when there are too many to list', async () => {
    const kv = fullKv([
        'chain:widgets/items:made:1',
        'chain:widgets/items:set:5',
        'chain:widgets/items:gone:8',
        // An earlier write of the record
        'chain:widgets/items:late:2',
        // A hook wrote the record again after the write of the rule
        'chain:widgets/items:again:3',
    ])
    const changes = [
        { id: 'made', old: null, record: { _version: 1 } },
        { id: 'set', old: { _version: 4 }, record: { _version: 5 } },
        { id: 'gone', old: { _version: 7 }, record: null },
        { id: 'late', old: { _version: 2 }, record: { _version: 3 } },
        { id: 'again', old: { _version: 2 }, record: { _version: 4 } },
    ]
    const marks = await marksOf('widgets/items', changes, kv as never)
    expect([...marks.keys()].sort()).toEqual(['again', 'gone', 'made', 'set'])
    expect(kv.list.mock.calls.length).toBeLessThanOrEqual(2)
})
