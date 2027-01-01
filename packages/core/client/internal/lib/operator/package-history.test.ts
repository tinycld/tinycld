import type { PackageOp } from '@ferrobase/client/operator'
import {
    operationText,
    permissionTexts,
} from '@tinycld/core/client/internal/lib/operator/package-history'
import { describe, expect, test } from 'vitest'

const op = (over: Partial<PackageOp> = {}): PackageOp => ({
    ...{ id: '1', kind: 'upgrade', state: 'done', plan: {}, error: null, backup: null },
    ...{ startedAt: 10, endedAt: 20, actor: 'cli', step: null },
    ...over,
})

describe('the text of an operation', () => {
    test('says its kind, state, time, changes and who started it', () => {
        const plan = {
            changes: [
                { package: 'shop', kind: 'upgrade', from: '1.0.0', to: '1.1.0', source: '/srv/x' },
                { package: 'crm', kind: 'install', from: null, to: '2.0.0' },
                { package: 'old', kind: 'uninstall', from: '0.1.0', to: null },
            ],
        }
        expect(operationText(op({ plan }))).toEqual({
            id: '1',
            title: 'Update',
            state: 'Done',
            at: 20,
            actor: 'By a command on the server',
            changes: ['shop: 1.0.0 → 1.1.0', 'crm: 2.0.0 (new)', 'old: 0.1.0 (removed)'],
            problem: undefined,
        })
    })

    test.each([
        ['install', 'Installation'],
        ['downgrade', 'Change to an older version'],
        ['uninstall', 'Removal'],
        ['base_set', 'Change of the apps of the server'],
        ['a_later_kind', 'Change of apps'],
    ])('of the kind %s', (kind, title) => {
        expect(operationText(op({ kind: kind as PackageOp['kind'] })).title).toBe(title)
    })

    test.each([
        ['planned', 'Not started'],
        ['running', 'In progress'],
        ['done_with_errors', 'Done, with an error'],
        ['failed', 'Failed'],
        ['interrupted', 'Stopped before its end'],
    ] as const)('in the state %s', (state, text) => {
        expect(operationText(op({ state })).state).toBe(text)
    })

    test('says a known error, and never the message of the server', () => {
        const error = { code: 'build_failed', step: 'build', message: '/srv/secret/path' }
        const { problem } = operationText(op({ state: 'failed', error }))
        expect(problem).toBe('The server could not build the apps.')
        const unknown = { code: 'a_later_code', message: '/srv/secret/path' }
        expect(operationText(op({ error: unknown })).problem).toBe('The operation had an error.')
    })

    // The codes of operation/live.rs, operation/steps.rs, operation/base_set.rs, the run of
    // the migrations and the fetch from npm that can end a row of the history
    test.each([
        ...['backup_failed', 'build_failed', 'data_loss_needs_permission', 'downgrade_diverged'],
        ...['interrupted', 'interrupted_after_commit', 'irreversible_migration', 'load_failed'],
        ...['memory_read_failed', 'native_line_retire_failed', 'no_down', 'not_enough_memory'],
        ...['npm_fetch_failed', 'npm_not_found', 'npm_auth', 'npm_integrity_missing'],
        ...['open_failed', 'operation_failed', 'operation_panicked', 'plan_internal_error'],
        ...['plan_stale', 'prebuilt_native_stale', 'release_failed', 'sessions_not_ended'],
        ...['shape_mismatch', 'stop_failed', 'stopped', 'storage', 'swap_failed'],
        ...['uninstall_left_objects', 'uninstall_needs_down', 'writer'],
    ])('has a text for the code %s', code => {
        expect(operationText(op({ error: { code } })).problem).not.toBe(
            'The operation had an error.'
        )
    })

    // The codes that the publish step of the app updates stores: those of `OtaError::code` in
    // ota/store.rs that an import, a release or a retire of an operation gives, and two of
    // operation/live.rs
    test.each([
        ...['ota_bundle_invalid', 'ota_no_fingerprint', 'plain_js_refused', 'ota_unknown_update'],
        ...['ota_limit', 'ota_store_invalid', 'ota_unknown_line'],
        ...['ios_link_set_missing', 'ios_link_set_invalid', 'ios_group_not_linked', 'io_error'],
        ...['release_failed', 'native_line_retire_failed'],
    ])('has the text of the app updates for the code %s', code => {
        expect(operationText(op({ error: { code } })).problem).toBe(
            'The server could not update the apps on mobile devices.'
        )
    })

    test('stands with a plan of a form that this app does not know', () => {
        const found = operationText(op({ plan: 'text', actor: 'u123', endedAt: null }))
        expect(found).toMatchObject({ changes: [], at: 10, actor: undefined })
    })
})

describe('the permissions of a package', () => {
    const none = { fetch: [], sql: false, listen: [] }

    test('says what it has', () => {
        const all = { fetch: ['api.example.com', '*'], sql: true, listen: ['imap'] }
        expect(permissionTexts({ asked: all, granted: all })).toEqual([
            'Can connect to: api.example.com, each host',
            'Can read and write the database directly',
            'Can open network services: imap',
        ])
        expect(permissionTexts({ asked: none, granted: none })).toEqual(['No special permission'])
    })

    test('says what it asks for and does not have', () => {
        const asked = { fetch: ['a.example.com'], sql: true, listen: [] }
        expect(permissionTexts({ asked, granted: none })).toEqual([
            'No special permission',
            'Asks for, and does not have: connections to other hosts, direct use of the database',
        ])
    })
})
