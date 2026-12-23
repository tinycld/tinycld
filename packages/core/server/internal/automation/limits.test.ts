import { EMAILS, POSTS } from '@tinycld/core/server/internal/automation/limits'
import { expect, test } from 'vitest'

test.each([EMAILS, POSTS])('the limits of $name can be kept, and their texts name them', budget => {
    const { ofRule, ofPerson } = budget
    for (const { count, reached } of [ofRule, ofPerson]) {
        expect(Number.isInteger(count)).toBe(true)
        expect(count).toBeGreaterThanOrEqual(1)
        // `kv` keeps the time of each send in one value of at most 64 KiB
        expect(count).toBeLessThanOrEqual(4_000)
        expect(reached).toContain(` ${count} `)
    }
    // Else no rule of a person could reach its own limit
    expect(ofPerson.count).toBeGreaterThanOrEqual(ofRule.count)
})
