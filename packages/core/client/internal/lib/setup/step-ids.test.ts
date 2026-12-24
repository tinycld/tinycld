import * as ids from '@tinycld/core/client/internal/lib/setup/step-ids'
import { describe, expect, it } from 'vitest'

// A spec finds each control by one of these ids. With one value for two controls, it finds the wrong one.
describe('setup test ids', () => {
    it('are distinct', () => {
        const values = Object.entries(ids)
            .filter(([name]) => name.startsWith('SETUP_'))
            .map(([, value]) => value)
        expect(values.length).toBeGreaterThan(5)
        expect(new Set(values).size).toBe(values.length)
    })
})
