import { describe, expect, it } from 'vitest'
import { createFileMatcher } from '../src/playwright-file-matcher'

// The matcher comes from Playwright's internal lib/util. This test fails
// first when a Playwright upgrade moves or changes it.
describe('createFileMatcher', () => {
    it('matches an absolute path by glob and by RegExp, and nothing for an empty list', () => {
        expect(createFileMatcher('**/*.spec.ts')('/ws/zoo/tests/a.spec.ts')).toBe(true)
        expect(createFileMatcher('**/*.spec.ts')('/ws/zoo/tests/a.test.ts')).toBe(false)
        expect(createFileMatcher([/work\.spec\.ts$/])('/ws/zoo/tests/work.spec.ts')).toBe(true)
        expect(createFileMatcher([])('/ws/zoo/tests/a.spec.ts')).toBe(false)
    })
})
