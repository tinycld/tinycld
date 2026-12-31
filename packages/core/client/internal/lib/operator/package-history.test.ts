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
        const error = { code: 'peer_conflict', step: 'plan', message: '/srv/secret/path' }
        const { problem } = operationText(op({ state: 'failed', error }))
        expect(problem).toBe('The apps do not fit each other.')
        const unknown = { code: 'a_later_code', message: '/srv/secret/path' }
        expect(operationText(op({ error: unknown })).problem).toBe('The operation had an error.')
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
