import { resultsOf } from '@tinycld/core/client/internal/lib/automation/run-results'
import { expect, test } from 'vitest'

test('the same action two times has two keys, and an empty message is none', () => {
    const stored = [
        { ref: 'gadgets:move', status: 'ok' },
        { ref: 'gadgets:move', status: 'skipped', message: 'It is there already.' },
        { ref: 'gadgets:move', status: 'error', message: '' },
    ]
    const results = resultsOf(stored)
    expect(results.map(({ status, message }) => [status, message])).toEqual([
        ['ok', undefined],
        ['skipped', 'It is there already.'],
        ['error', undefined],
    ])
    expect(new Set(results.map(({ key }) => key)).size).toBe(3)
})

test('an unknown status is an error, and what is no result is left out', () => {
    const stored = [{ ref: 'a:b', status: 'later' }, null, 'x', { status: 'ok' }]
    expect(resultsOf(stored)).toMatchObject([{ ref: 'a:b', status: 'error' }])
    for (const other of [null, undefined, {}]) expect(resultsOf(other)).toEqual([])
})
