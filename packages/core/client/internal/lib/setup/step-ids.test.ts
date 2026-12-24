import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as ids from '@tinycld/core/client/internal/lib/setup/step-ids'
import { describe, expect, it } from 'vitest'

describe('setup test ids', () => {
    // A spec finds each control by one of these ids. With one value for two controls, it finds the wrong one.
    it('are distinct', () => {
        const values = Object.entries(ids)
            .filter(([name]) => name.startsWith('SETUP_'))
            .map(([, value]) => value)
        expect(values.length).toBeGreaterThan(5)
        expect(new Set(values).size).toBe(values.length)
    })

    it('are in a file that plain Node can load, with no import', () => {
        const source = readFileSync(join(import.meta.dirname, 'step-ids.ts'), 'utf8')
        expect(source).toContain('CORE_STEP_IDS')
        expect(source).not.toMatch(/^\s*import\b|\bfrom ['"]|\b(import|require)\(/m)
    })
})
