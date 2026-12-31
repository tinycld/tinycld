import { upgradeNotice } from '@tinycld/core/server/internal/upgrades/notice'
import { describe, expect, test } from 'vitest'

const result = (changes: Record<string, unknown> = {}) => ({
    runId: 'run1',
    state: 'failed',
    code: 'swap_failed',
    packages: [{ name: 'crm', from: '1.0.0', to: '1.1.0' }],
    wayBack: { kind: 'notNeeded' },
    ...changes,
})

describe('a result that the administrators must hear of', () => {
    test.each([
        ['a failure', {}, 'The old versions stay in use.'],
        ['a failure with no way back', { wayBack: null }, 'The old versions stay in use.'],
        [
            'a stopped server',
            { state: 'interrupted', code: null, wayBack: null },
            'The server stopped during the update.',
        ],
        [
            'an error after the change',
            { state: 'done_with_errors', wayBack: null },
            'The update ended with an error.',
        ],
        [
            'a downgrade',
            { state: 'done', wayBack: { kind: 'downgraded', operation: 'op2' } },
            'The server went back to the old versions.',
        ],
        [
            'a way back by hand',
            { wayBack: { kind: 'manual', preMigrationSet: null } },
            'The server could not go back to the old versions. Somebody must look at the server.',
        ],
        [
            'a way back that did not run, also with a code that is tried again',
            { code: 'set_changed', wayBack: { kind: 'notRun', code: 'x' } },
            'The new versions are in use, and the update had an error. Somebody must look at the server.',
        ],
    ])('%s', (_name, changes, text) => {
        expect(upgradeNotice(result(changes))).toEqual({
            title: 'An automatic update of apps failed',
            body: `${text} Apps: crm 1.0.0 → 1.1.0`,
        })
    })

    test('with no app', () => {
        expect(upgradeNotice(result({ packages: [] }))?.body).toBe('The old versions stay in use.')
    })
})

test.each([
    ['a good update', { state: 'done', code: null, wayBack: null }],
    ['no registry', { code: 'npm_unreachable' }],
    ['a busy server', { code: 'window_closed', wayBack: null }],
    ['an app that changed', { code: 'set_changed' }],
    ['too little memory', { code: 'not_enough_memory' }],
])('%s makes no notice', (_name, changes) => {
    expect(upgradeNotice(result(changes))).toBeNull()
})

test('a payload of another form is an error', () => {
    expect(() => upgradeNotice({ runId: 'run1' })).toThrow()
})
