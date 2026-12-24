import { diffOf, isSame, snapshotOf } from '@tinycld/core/server/internal/audit/diff'
import { describe, expect, test } from 'vitest'

describe('diffOf', () => {
    test('gives the old and the new value of each changed field, and hides a redacted one', () => {
        const old = { id: '1', title: 'a', color: 'red', token: 'x' }
        expect(diffOf(old, { ...old, title: 'b', token: 'y' }, ['token'])).toEqual({
            title: { before: 'a', after: 'b' },
            token: { before: '[redacted]', after: '[redacted]', redacted: true },
        })
        expect(diffOf(old, { ...old }, ['token'])).toEqual({})
    })

    test('the id, the dates of the row and the system fields do not count', () => {
        const old = { id: '1', created: 1, updated: 1, _version: 1, title: 'a' }
        const record = { id: '2', created: 2, updated: 2, _version: 2, title: 'a' }
        expect(diffOf(old, record, [])).toEqual({})
    })

    test('compares the structure of a value, not its text', () => {
        const tags = (value: unknown) => ({ tags: value })
        for (const [before, after] of [
            [['a,b'], ['a', 'b']],
            [
                ['a', 'b'],
                ['b', 'a'],
            ],
            [['1'], [1]],
            [{ a: 1 }, { a: 2 }],
            [{ a: 1 }, { b: 1 }],
            [{ a: 1 }, { a: 1, b: null }],
            [{ 0: 'a' }, ['a']],
            [null, {}],
            [null, ''],
        ]) {
            expect(diffOf(tags(before), tags(after), [])).toEqual({ tags: { before, after } })
        }
        for (const [before, after] of [
            [
                ['a', { b: [1] }],
                ['a', { b: [1] }],
            ],
            [
                { a: 1, b: { c: 2 } },
                { b: { c: 2 }, a: 1 },
            ],
            [null, undefined],
        ]) {
            expect(diffOf(tags(before), tags(after), [])).toEqual({})
        }
    })
})

test.each<[string, unknown, unknown, boolean]>([
    ['a longer list', [1], [1, 2], false],
    ['a longer list in an object', { a: [1] }, { a: [1, 2] }, false],
    ['a list and an object with the same elements', ['a'], { 0: 'a' }, false],
    ['an empty list and an empty object', [], {}, false],
    ['another order of keys', { a: 1, b: [2] }, { b: [2], a: 1 }, true],
    ['another order of elements', [1, 2], [2, 1], false],
])('isSame: %s, in both orders', (_name, a, b, expected) => {
    expect(isSame(a, b)).toBe(expected)
    expect(isSame(b, a)).toBe(expected)
})

test('snapshotOf gives each field but those of the system, and hides a redacted one', () => {
    const record = { id: '1', created: 1, updated: 1, _version: 3, title: 'a', note: null }
    expect(snapshotOf({ ...record, token: 'x' }, ['token'])).toEqual({
        title: 'a',
        note: null,
        token: '[redacted]',
    })
})
