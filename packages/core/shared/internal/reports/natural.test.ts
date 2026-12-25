import { expect, test } from 'vitest'
import { naturalKey } from './natural'

test('a run of digits sorts as a number', () => {
    const nines = '9'.repeat(19)
    const sorted = [
        '',
        'A-2',
        'a-3',
        'A-10',
        'B-1',
        `x${nines}`,
        'x18446744073709551616',
        `x1${'0'.repeat(20)}`,
    ]
    const keys = sorted.map(naturalKey)
    expect(keys.toSorted()).toEqual(keys)
})

test.each([
    ['A-02', 'a-2'],
    ['Bin 007x', 'bin 7X'],
    ['Straße', 'STRASSE'],
    ['ÉTAGÈRE', 'étagère'],
])('%s and %s have one key', (one, other) => {
    expect(naturalKey(one)).toBe(naturalKey(other))
})
