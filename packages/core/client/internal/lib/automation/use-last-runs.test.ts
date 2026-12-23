import {
    newestOfEach,
    stateOfRun,
} from '@tinycld/core/client/internal/lib/automation/use-last-runs'
import { expect, test } from 'vitest'

test('the state of a run', () => {
    const run = { error: null, finished_at: 5, matched: true }
    expect(stateOfRun(run)).toBe('matched')
    expect(stateOfRun({ ...run, matched: false })).toBe('unmatched')
    expect(stateOfRun({ ...run, finished_at: null })).toBe('running')
    expect(stateOfRun({ ...run, error: 'It failed.' })).toBe('failed')
    expect(stateOfRun({ ...run, finished_at: null, error: 'It failed.' })).toBe('failed')
})

test('the newest state of each rule wins, in any order of the rows', () => {
    const rows = [
        { rule: 'a', at: 2, state: 'failed' as const },
        { rule: 'a', at: 3, state: 'running' as const },
        { rule: 'b', at: 1, state: 'matched' as const },
        { rule: 'c', at: null, state: 'matched' as const },
    ]
    for (const given of [rows, rows.toReversed()]) {
        expect([...newestOfEach(given)].sort()).toEqual([
            ['a', { state: 'running', firedAt: 3 }],
            ['b', { state: 'matched', firedAt: 1 }],
        ])
    }
})
