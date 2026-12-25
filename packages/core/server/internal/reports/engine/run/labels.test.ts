import { labelText } from '@tinycld/core/server/internal/reports/engine/run/labels'
import { describe, expect, it } from 'vitest'

describe('labelText', () => {
    it('writes a date-time as a day and a time in UTC, from milliseconds or from a text', () => {
        const instant = Date.UTC(2026, 11, 25, 14, 3)
        const text = 'Dec 25, 2026, 2:03 PM UTC'
        expect(labelText(instant, 'datetime', '')).toBe(text)
        expect(labelText(new Date(instant).toISOString(), 'datetime', '')).toBe(text)
    })

    it('leaves a text that is no instant as it is', () => {
        expect(labelText('soon', 'datetime', '')).toBe('soon')
    })
})
