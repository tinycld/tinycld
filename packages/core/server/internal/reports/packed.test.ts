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

test('a list past its size is refused, and the bytes count, not the letters', () => {
    const fill = (text: string) => {
        const list = new PackedList<string>(1000)
        for (let i = 0; i < 64; i++) list.push(text)
    }
    expect(() => fill('0123456789')).not.toThrow()
    expect(() => fill('日本語日本語日本語日')).toThrow(TooLarge)
})

test('other data of the report takes a part of the size', () => {
    const list = new PackedList<string>(1000)
    list.reserve(600)
    expect(() => list.reserve(401)).toThrow(TooLarge)
})
