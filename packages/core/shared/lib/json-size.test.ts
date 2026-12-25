import { beforeEach, describe, expect, test } from 'vitest'
import { isJsonLarger } from './json-size'

const VALUES: [string, unknown][] = [
    ['null', null],
    ['a number', -12.5],
    ['a text with quotes, a line break and an emoji', '"\n🙂é'],
    ['an empty list', []],
    ['an empty object', {}],
    ['an empty key', { '': 1 }],
    ['a list of small parts', [1, 'a', true, null, {}, []]],
    ['an object in an object', { a: { b: [{ c: 'é' }] }, 'k"': false }],
]
test.each(VALUES)('%s: the limit is the exact size of the JSON text', (_, value) => {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength
    expect(isJsonLarger(value, bytes)).toBe(false)
    expect(isJsonLarger(value, bytes - 1)).toBe(true)
})

test('no value counts as null', () => {
    expect(isJsonLarger(undefined, 4)).toBe(false)
    expect(isJsonLarger(undefined, 3)).toBe(true)
})

describe('a value with many small parts: it reads only the parts that fit in the limit', () => {
    let reads = 0
    const counted = {
        enumerable: true,
        get: () => {
            reads += 1
            return 1
        },
    }
    beforeEach(() => {
        reads = 0
    })

    test('lists of objects', () => {
        const part = () => Object.defineProperty({}, 'a', counted)
        const lists = Array.from({ length: 1000 }, () => Array.from({ length: 100 }, part))
        expect(isJsonLarger(lists, 16 * 1024)).toBe(true)
        // `{"a":1},` has 8 bytes
        expect(reads).toBeLessThanOrEqual((16 * 1024) / 8)
    })

    test('one object with many keys', () => {
        const wide = {}
        for (let index = 0; index < 20_000; index += 1) {
            Object.defineProperty(wide, `k${index}`, counted)
        }
        expect(isJsonLarger(wide, 16 * 1024)).toBe(true)
        expect(reads).toBe(0)
    })
})

test('a very deep list', () => {
    let deep: unknown[] = []
    for (let depth = 0; depth < 100_000; depth += 1) deep = [deep]
    expect(isJsonLarger(deep, 16 * 1024)).toBe(true)
})
