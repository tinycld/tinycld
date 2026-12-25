import { expect, test } from 'vitest'
import { PackedList, TooLarge } from './packed'

test.each([0, 1, 63, 64, 65, 200])('a list of %d values gives each one again', count => {
    const list = new PackedList<unknown[]>(1024 * 1024)
    const values = Array.from({ length: count }, (_, i) => [i, `ü ${i}`, null, true])
    for (const value of values) list.push(value)
    expect(list.length).toBe(count)
    expect([...list]).toEqual(values)
    expect(values.map((_, i) => list.at(i))).toEqual(values)
    expect(list.at(count)).toBeUndefined()
})

test('long values are in blocks of other sizes, and each one has its place', () => {
    const list = new PackedList<string>(1024 * 1024)
    const values = Array.from({ length: 200 }, (_, i) => `${i} ${'x'.repeat(i % 7 ? 10 : 9000)}`)
    for (const value of values) list.push(value)
    expect(list.length).toBe(200)
    expect([...list]).toEqual(values)
    // Not in their order, so that the search finds each block
    const places = values.map((_, i) => (i * 77) % 200)
    expect(places.map(i => list.at(i))).toEqual(places.map(i => values[i]))
    expect(list.at(200)).toBeUndefined()
})

test('a list past its size is refused, and the bytes count, not the letters', () => {
    const fill = (text: string) => {
        const list = new PackedList<string>(1000)
        for (let i = 0; i < 64; i++) list.push(text)
    }
    expect(() => fill('0123456789')).not.toThrow()
    expect(() => fill('日本語日本語日本語日')).toThrow(TooLarge)
})

test('a cleared list is empty and has its whole size again', () => {
    const list = new PackedList<string>(1000)
    const values = (letter: string) => Array.from({ length: 65 }, () => letter.repeat(8))
    for (const value of values('a')) list.push(value)
    expect(list.at(0)).toBe('aaaaaaaa')
    list.clear()
    expect([list.length, [...list], list.at(0)]).toEqual([0, [], undefined])
    for (const value of values('b')) list.push(value)
    expect([...list]).toEqual(values('b'))
    expect(list.at(0)).toBe('bbbbbbbb')
})

test('other data of the report takes a part of the size', () => {
    const list = new PackedList<string>(1000)
    list.reserve(600)
    expect(() => list.reserve(401)).toThrow(TooLarge)
})
