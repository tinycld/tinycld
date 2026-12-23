import { mergeOrder, orderPackages } from '@tinycld/core/client/internal/lib/package-order'
import { describe, expect, it } from 'vitest'

const [a, b, c] = ['a', 'b', 'c'].map(name => ({ package: name }))
// The list comes in the default order
const all = [a, b, c]

describe('orderPackages', () => {
    it('gives the saved names first, then the others in the default order', () => {
        expect(orderPackages(all, ['c', 'gone'])).toEqual([c, a, b])
    })

    it('gives the default order when nothing is saved', () => {
        expect(orderPackages(all, [])).toEqual(all)
    })

    it('gives a package one time when its name is saved two times', () => {
        expect(orderPackages(all, ['b', 'b'])).toEqual([b, a, c])
    })
})

describe('mergeOrder', () => {
    it('saves the new order', () => {
        expect(mergeOrder([], ['b', 'a', 'c'])).toEqual(['b', 'a', 'c'])
        expect(mergeOrder(['b', 'a', 'c'], ['c', 'b', 'a'])).toEqual(['c', 'b', 'a'])
    })

    it('keeps a name that is not installed at its place in the list', () => {
        expect(mergeOrder(['c', 'gone', 'a'], ['a', 'b', 'c'])).toEqual(['a', 'gone', 'b', 'c'])
        expect(mergeOrder(['gone', 'a'], ['b', 'a'])).toEqual(['gone', 'b', 'a'])
    })

    it('saves each name one time', () => {
        expect(mergeOrder(['a', 'gone', 'a', 'gone'], ['b', 'a'])).toEqual(['b', 'gone', 'a'])
    })
})
