import { describe, expect, it } from 'vitest'
import { recordHrefOf } from './record-href'

const mountOf = (name: string) => (name === 'widgets' ? '/a/widgets' : null)

describe('recordHrefOf', () => {
    it('puts the path below the address of its package', () => {
        expect(recordHrefOf('widgets/gear/7', mountOf)).toBe('/a/widgets/gear/7')
        expect(recordHrefOf('/widgets/gear/7', mountOf)).toBe('/a/widgets/gear/7')
    })

    it('keeps the query and the hash', () => {
        expect(recordHrefOf('widgets?tab=a#top', mountOf)).toBe('/a/widgets?tab=a#top')
        expect(recordHrefOf('widgets/gear?from=x', mountOf)).toBe('/a/widgets/gear?from=x')
    })

    it('gives nothing for a package with no page', () => {
        expect(recordHrefOf('gadgets/part/1', mountOf)).toBeNull()
        expect(recordHrefOf('', mountOf)).toBeNull()
    })
})
