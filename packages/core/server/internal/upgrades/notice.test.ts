// Each payload here is one that Ferrobase sends: its README, "Automatic upgrades", the table of the outcomes.
import { upgradeNotice } from '@tinycld/core/server/internal/upgrades/notice'
import { describe, expect, test } from 'vitest'

const MOVE = { name: 'crm', from: '1.0.0', to: '1.1.0' }

const result = (
    state: string,
    code: string | null,
    wayBack: Record<string, unknown> | null,
    packages = [MOVE]
) => ({ runId: 'run1', state, code, packages, wayBack })

const NOT_NEEDED = { kind: 'notNeeded' }
const NOT_AGAIN = 'The old versions stay in use. The server does not try these versions again.'

describe('a result that the administrators must hear of', () => {
    test.each([
        [
            'a set that the server refuses',
            result('failed', 'data_loss_needs_permission', null),
            'The old versions stay in use.',
        ],
        ['an upgrade that fails', result('failed', 'hook_timeout', NOT_NEEDED), NOT_AGAIN],
        [
            'a way back',
            result('done_with_errors', 'swap_failed', { kind: 'downgraded', operation: 'op2' }),
            'The server went back to the old versions.',
        ],
        [
            'a way back that fails',
            result('failed', 'swap_failed', {
                kind: 'manual',
                code: 'no_down',
                preMigrationSet: 'set1',
            }),
            'The server could not go back to the old versions. Somebody must look at the server.',
        ],
        [
            'an end that is not known',
            result('failed', 'operation_end_unrecorded', {
                kind: 'manual',
                code: 'operation_end_unrecorded',
                preMigrationSet: null,
            }),
            'The server could not go back to the old versions. Somebody must look at the server.',
        ],
        [
            'an error after the change',
            result('done_with_errors', 'hook_failed', { kind: 'notRun', code: 'hook_failed' }),
            'The new versions are in use, and the update had an error. Somebody must look at the server.',
        ],
        [
            'a stopped server, where no way back was tried',
            result('interrupted', 'interrupted', { kind: 'manual', preMigrationSet: 'set1' }),
            'The server stopped during the update. Somebody must look at the server to see which versions are in use.',
        ],
    ])('%s', (_name, payload, text) => {
        expect(upgradeNotice(payload)).toEqual({
            title: 'An automatic update of apps failed',
            body: `${text} Apps: crm 1.0.0 → 1.1.0`,
        })
    })

    test('with no app', () => {
        const payload = result('failed', 'storage', null, [])
        expect(upgradeNotice(payload)?.body).toBe('The old versions stay in use.')
    })
})

describe.each([
    'npm_unreachable',
    'window_closed',
    'set_changed',
    'not_enough_memory',
])('the code %s', code => {
    test('before the upgrade started makes no notice: the next window tries again', () => {
        expect(upgradeNotice(result('failed', code, null))).toBeNull()
    })
})

// The server sends no way back for a closed window: no upgrade started then
test.each([
    'npm_unreachable',
    'set_changed',
    'not_enough_memory',
])('the code %s from an upgrade that started makes a notice', code => {
    expect(upgradeNotice(result('failed', code, NOT_NEEDED))?.body).toContain(NOT_AGAIN)
})

test('a good update, or a window with no new version, makes no notice', () => {
    expect(upgradeNotice(result('done', null, null))).toBeNull()
    expect(upgradeNotice(result('done', null, null, []))).toBeNull()
})

test('a payload of another form is an error', () => {
    expect(() => upgradeNotice({ runId: 'run1' })).toThrow()
})
