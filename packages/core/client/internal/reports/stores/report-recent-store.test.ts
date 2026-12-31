import { describe, expect, it } from 'vitest'
import { withRun } from './report-recent-store'

describe('withRun', () => {
    it('records a report’s last run', () => {
        expect(withRun({}, 'r1', '2026-10-31T10:00:00.000Z')).toEqual({
            r1: '2026-10-31T10:00:00.000Z',
        })
    })

    it('keeps the newest runs when the list is full', () => {
        const lastRun = {
            a: '2026-10-01T00:00:00.000Z',
            b: '2026-10-03T00:00:00.000Z',
            c: '2026-10-02T00:00:00.000Z',
        }
        expect(withRun(lastRun, 'd', '2026-10-04T00:00:00.000Z', 3)).toEqual({
            b: '2026-10-03T00:00:00.000Z',
            c: '2026-10-02T00:00:00.000Z',
            d: '2026-10-04T00:00:00.000Z',
        })
    })
})
