// A test server runs no automatic update, so only these tests have its results.
import type { AutoUpgradeResult, OperatorRun } from '@ferrobase/client/operator'
import { lastUpdateOf } from '@tinycld/core/client/internal/lib/operator/last-update'
import { describe, expect, test } from 'vitest'

const MOVE = { name: 'crm', from: '1.0.0', to: '1.1.0' }

function run(
    state: OperatorRun['state'],
    result: AutoUpgradeResult | null,
    changes: Partial<OperatorRun> = {}
): OperatorRun {
    return {
        ...{ id: 'run1', group: 'packages', fn: 'auto_upgrade', actor: 'system' },
        ...{ credential: 'system', step: null, rev: 2, progress: null, error: null },
        links: { packageOp: null, backupSet: null },
        ...{ createdAt: 1000, updatedAt: 2000, endedAt: 2000 },
        state,
        result,
        ...changes,
    }
}

const result = (changes: Partial<AutoUpgradeResult> = {}): AutoUpgradeResult => ({
    packages: [MOVE],
    operation: 'op1',
    wayBack: null,
    ...changes,
})

test('a good update names each package', () => {
    expect(lastUpdateOf([run('done', result())])).toEqual({
        at: 2000,
        status: 'The apps were updated.',
        packages: ['crm: 1.0.0 → 1.1.0'],
        leftOut: [],
        notes: [],
    })
})

test('the first run of the automatic upgrade is the last one', () => {
    const other = run('failed', null, { id: 'other', fn: 'another', createdAt: 3000 })
    const shown = lastUpdateOf([other, run('done', result()), run('failed', null)])
    expect(shown?.status).toBe('The apps were updated.')
    expect(lastUpdateOf([other])).toBeNull()
    expect(lastUpdateOf([])).toBeNull()
})

const NOT_NEEDED = { kind: 'notNeeded' } as const

test.each([
    ['done', result({ packages: [] }), null, 'No app had a new version.'],
    ['running', null, null, 'An update is running now.'],
    ['interrupted', null, null, 'The server stopped during the update.'],
    ['failed', result(), 'data_loss_needs_permission', 'The update failed.'],
    ['failed', result({ wayBack: NOT_NEEDED }), 'hook_timeout', 'The update failed.'],
    [
        'done_with_errors',
        result({ wayBack: { kind: 'downgraded', operation: 'op2' } }),
        'swap_failed',
        'The update ended with an error.',
    ],
] as const)('a run that is %s with the code %s of %o', (state, given, error, status) => {
    expect(lastUpdateOf([run(state, given, { error })])?.status).toBe(status)
})

test.each([
    ['npm_unreachable', 'The package registry did not answer. The next time tries again.'],
    ['git_fetch_failed', 'The source of an app did not answer. The next time tries again.'],
    ['window_closed', 'The server was busy for all of the time. The next time tries again.'],
    ['set_changed', 'An app changed during the update. The next time tries again.'],
    ['not_enough_memory', 'The server did not have enough memory. The next time tries again.'],
])('the code %s promises a new try only when no upgrade started', (error, text) => {
    expect(lastUpdateOf([run('failed', result(), { error })])?.status).toBe(text)
    // The server sends no way back for a closed window: no upgrade started then
    if (error === 'window_closed') return
    const started = run('failed', result({ wayBack: NOT_NEEDED }), { error })
    expect(lastUpdateOf([started])).toMatchObject({
        status: 'The update failed.',
        notes: ['The old versions stay in use. The server does not try these versions again.'],
    })
})

test('a window where each new version was left out updated nothing', () => {
    const leftOut = [{ name: 'shop', from: '2.0.0', to: '3.0.0', reason: 'major' }]
    const shown = lastUpdateOf([run('done', result({ packages: [], leftOut }))])
    expect(shown?.status).toBe('No app was updated.')
})

test('a stopped server says that nobody knows which versions are in use', () => {
    const stopped = result({ wayBack: { kind: 'manual', preMigrationSet: 'set1' } })
    expect(lastUpdateOf([run('interrupted', stopped, { error: 'interrupted' })])).toMatchObject({
        status: 'The server stopped during the update.',
        notes: ['Somebody must look at the server to see which versions are in use.'],
    })
})

test.each([
    [
        'major',
        'It is a new major version, or a step that can change how the app works. Somebody must update it by hand.',
    ],
    ['data_loss_needs_permission', 'The new version deletes data.'],
    ['grant_missing', 'The new version asks for a new permission.'],
    ['peer_conflict', 'It does not fit the other apps.'],
    ['npm_no_version', 'The package registry has no version that fits.'],
    ['git_no_version', 'The source of the app has no version that fits.'],
    ['git_fetch_failed', 'The source of the app did not answer. The next time tries again.'],
    [
        'git_moving_ref',
        'Its source has no version numbers that the server can follow. Somebody must update it by hand.',
    ],
    ['git_ref_unparsable', 'The server cannot read where it came from. Install the app again.'],
    ['a_code_of_a_later_server', 'The new version cannot be installed.'],
])('an app that was left out with the reason %s', (reason, text) => {
    const leftOut = [{ name: 'shop', from: '2.0.0', reason }]
    const shown = lastUpdateOf([run('done', result({ leftOut }))])
    expect(shown?.leftOut).toEqual([`shop 2.0.0: ${text}`])
})

test('an app that was left out names the version that it did not get', () => {
    const leftOut = [{ name: 'shop', from: '2.0.0', to: '3.0.0', reason: 'major' }]
    const shown = lastUpdateOf([run('done', result({ leftOut }))])
    expect(shown?.leftOut[0]).toMatch(/^shop 2\.0\.0 → 3\.0\.0: /)
})

describe('what a person must know', () => {
    const notesOf = (changes: Partial<AutoUpgradeResult>, state: OperatorRun['state'] = 'failed') =>
        lastUpdateOf([run(state, result(changes))])?.notes

    test.each([
        [
            'done_with_errors',
            { kind: 'downgraded', operation: 'op2' },
            'The server went back to the old versions.',
        ],
        [
            'failed',
            { kind: 'manual', code: 'no_down', preMigrationSet: null },
            'Somebody must look at the server: it could not go back to the old versions.',
        ],
        [
            'done_with_errors',
            { kind: 'notRun', code: 'hook_failed' },
            'Somebody must look at the server: the new versions are in use, and the update had an error.',
        ],
    ] as const)('a run that is %s with the way back %o', (state, wayBack, text) => {
        expect(notesOf({ wayBack }, state)).toEqual([text])
    })

    test('a set that failed before', () => {
        expect(notesOf({ skipped: 'set_failed_before' })).toEqual([
            'These versions failed before, so the server did not try them again. A newer version gets its turn.',
        ])
    })
})

test('a result that the app cannot read leaves the status', () => {
    const shown = lastUpdateOf([run('failed', null, { result: { packages: 'none' } })])
    expect(shown).toMatchObject({ status: 'The update failed.', packages: [], notes: [] })
})
