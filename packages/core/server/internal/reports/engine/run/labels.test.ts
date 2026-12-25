import { labelText } from '@tinycld/core/server/internal/reports/engine/run/labels'
import { describe, expect, it } from 'vitest'

describe('labelText', () => {
    // Kolkata: 5 hours and 30 minutes ahead of UTC at each instant
    const zone = { name: 'Asia/Kolkata', changes: [[0, 330]] as [number, number][] }

    it('writes a date-time in the zone of the reader, from milliseconds or from a text', () => {
        const instant = Date.UTC(2026, 11, 25, 20, 3)
        const text = 'Dec 26, 2026, 1:33 AM'
        expect(labelText(instant, 'datetime', '', zone)).toBe(text)
        expect(labelText(new Date(instant).toISOString(), 'datetime', '', zone)).toBe(text)
    })

    it('leaves a text that is no instant as it is', () => {
        expect(labelText('soon', 'datetime', '', zone)).toBe('soon')
    })
})
