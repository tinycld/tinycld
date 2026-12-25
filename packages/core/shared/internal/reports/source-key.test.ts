import { describe, expect, it } from 'vitest'
import { packageOfSource } from './source-key'

describe('packageOfSource', () => {
    it('is the part before the first dot', () => {
        expect(packageOfSource('sales.orders')).toBe('sales')
        expect(packageOfSource('zoo.pens.v2')).toBe('zoo')
    })

    it('is the whole key with no dot', () => {
        expect(packageOfSource('sales')).toBe('sales')
    })
})
