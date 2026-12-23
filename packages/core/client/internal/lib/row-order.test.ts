import { moveItem, nextPlace, settleOrders } from '@tinycld/core/client/internal/lib/row-order'
import { describe, expect, it } from 'vitest'

const none = () => false
/** The rows with a capital letter are fixed. */
const isCapital = (row: string) => row !== row.toLowerCase()

describe('moveItem', () => {
    it('puts a row in its new place, also at the ends', () => {
        const list = ['a', 'b', 'c']
        expect(moveItem(list, 0, 1, none)).toEqual(['b', 'a', 'c'])
        expect(moveItem(list, 0, 2, none)).toEqual(['b', 'c', 'a'])
        expect(moveItem(list, 2, 0, none)).toEqual(['c', 'a', 'b'])
        expect(list).toEqual(['a', 'b', 'c'])
    })

    it.each([
        [0, 0],
        [0, 3],
        [0, -1],
        [3, 0],
        [-1, 0],
    ])('changes nothing from %i to %i', (from, to) => {
        expect(moveItem(['a', 'b', 'c'], from, to, none)).toEqual(['a', 'b', 'c'])
    })

    it('moves no fixed row, and puts no row in the place of one', () => {
        expect(moveItem(['a', 'F', 'b'], 1, 0, isCapital)).toEqual(['a', 'F', 'b'])
        expect(moveItem(['a', 'F', 'b'], 0, 1, isCapital)).toEqual(['a', 'F', 'b'])
    })

    it('moves a row across a fixed one, as a drag does', () => {
        expect(moveItem(['a', 'F', 'b'], 0, 2, isCapital)).toEqual(['F', 'b', 'a'])
    })

    it('leaves the only row', () => {
        expect(moveItem(['a'], 0, 1, none)).toEqual(['a'])
        expect(moveItem([], 0, 0, none)).toEqual([])
    })
})

describe('nextPlace', () => {
    it('is the next row in the direction, and null at the end', () => {
        const list = ['a', 'b', 'c']
        expect(nextPlace(list, 0, 'down', none)).toBe(1)
        expect(nextPlace(list, 1, 'up', none)).toBe(0)
        expect(nextPlace(list, 0, 'up', none)).toBeNull()
        expect(nextPlace(list, 2, 'down', none)).toBeNull()
        expect(nextPlace(['a'], 0, 'down', none)).toBeNull()
    })

    it('goes over the fixed rows', () => {
        expect(nextPlace(['a', 'F', 'G', 'b'], 0, 'down', isCapital)).toBe(3)
        expect(nextPlace(['a', 'F', 'G', 'b'], 3, 'up', isCapital)).toBe(0)
        expect(nextPlace(['F', 'a', 'G'], 1, 'up', isCapital)).toBeNull()
        expect(nextPlace(['F', 'a', 'G'], 1, 'down', isCapital)).toBeNull()
    })

    it('is null for a fixed row and for a row that is not there', () => {
        expect(nextPlace(['a', 'F', 'b'], 1, 'down', isCapital)).toBeNull()
        expect(nextPlace(['a', 'b'], -1, 'down', none)).toBeNull()
    })
})

describe('settleOrders', () => {
    const [first, second, third] = [
        ['b', 'a', 'c'],
        ['b', 'c', 'a'],
        ['c', 'b', 'a'],
    ]
    const start = ['a', 'b', 'c']

    it('keeps the later orders when an earlier one comes back', () => {
        expect(settleOrders([first, second], start, first)).toEqual([second])
        expect(settleOrders([first, second], start, second)).toEqual([])
    })

    it('keeps all of them while the rows come again in the same order', () => {
        expect(settleOrders([first], start, [...start])).toEqual([first])
    })

    it('drops them when another order comes, such as the old one after a refused save', () => {
        expect(settleOrders([second], first, start)).toEqual([])
        expect(settleOrders([first], start, third)).toEqual([])
        expect(settleOrders([first], start, ['a', 'b'])).toEqual([])
    })
})
