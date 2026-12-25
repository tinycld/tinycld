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

describe('a long value', () => {
    const cut = (start: string, length: number) => `${start}… [cut, ${length} characters in all]`
    const x = (length: number) => 'x'.repeat(length)

    test('a text has 2,000 characters at most, and says how long it was', () => {
        const old = { title: x(2_000), note: x(900_000) }
        expect(diffOf(old, { title: x(2_001), note: 'short' }, [])).toEqual({
            title: { before: x(2_000), after: cut(x(2_000), 2_001) },
            note: { before: cut(x(2_000), 900_000), after: 'short' },
        })
        expect(snapshotOf(old, [])).toEqual({ title: x(2_000), note: cut(x(2_000), 900_000) })
    })

    test('a change behind the cut counts', () => {
        const [before, after] = [`${x(3_000)}a`, `${x(3_000)}b`]
        const both = cut(x(2_000), 3_001)
        expect(diffOf({ title: before }, { title: after }, [])).toEqual({
            title: { before: both, after: both },
        })
    })

    test('the cut does not break an emoji', () => {
        const { title } = snapshotOf({ title: `${x(1_999)}😀 end` }, [])
        expect(title).toBe(cut(x(1_999), 2_005))
    })

    test('a redacted value stays hidden, and nothing tells its length', () => {
        const old = { token: x(5_000) }
        const hidden = { before: '[redacted]', after: '[redacted]', redacted: true }
        expect(diffOf(old, { token: x(5_001) }, ['token'])).toEqual({ token: hidden })
        expect(snapshotOf(old, ['token'])).toEqual({ token: '[redacted]' })
    })

    // The JSON of a list with one text has 4 characters more than the text
    test('JSON of 64 KiB stays whole, and a longer one becomes the start of its text', () => {
        const largest = [x(65_532)]
        expect(snapshotOf({ tags: largest }, [])).toEqual({ tags: largest })
        const longer = [x(65_533)]
        expect(snapshotOf({ tags: longer }, [])).toEqual({
            tags: cut(`["${x(65_533)}"`, 65_537),
        })
    })

    test('a text in a json field has the limit of JSON', () => {
        const value = x(65_534)
        expect(snapshotOf({ value }, [], ['value'])).toEqual({ value })
        expect(diffOf({ value }, { value: 'short' }, [], ['value'])).toEqual({
            value: { before: value, after: 'short' },
        })
        expect(snapshotOf({ value: `${value}x` }, [], ['value'])).toEqual({
            value: cut(`"${value}x`, 65_537),
        })
    })

    test('a number, a boolean and null do not change', () => {
        const record = { size: 1, isOpen: false, note: null }
        expect(snapshotOf(record, [], ['size'])).toEqual(record)
    })
})

test('snapshotOf gives each field but those of the system, and hides a redacted one', () => {
    const record = { id: '1', created: 1, updated: 1, _version: 3, title: 'a', note: null }
    expect(snapshotOf({ ...record, token: 'x' }, ['token'])).toEqual({
        title: 'a',
        note: null,
        token: '[redacted]',
    })
})
