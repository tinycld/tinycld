import { type AuditConfig, type AuditHooks, auditCollection } from '@tinycld/core/server/audit'
import { expect, test } from 'vitest'

type Run = Parameters<AuditHooks['beforeCommit']>[1]

/** Gives a change to the hook of `auditCollection`. The names are checked before the first use of `db`. */
function change(config: AuditConfig) {
    let run: Run | undefined
    const hooks: AuditHooks = {
        beforeCommit(_address, registered) {
            run = registered
        },
    }
    auditCollection({ hooks }, 'widgets/parts', config)
    const unused = () => Promise.reject(new Error('the hook used db'))
    return run?.({
        changes: [{ id: '1', old: null, record: { id: '1', title: 'Bolt', token: null } }],
        user: { id: 'u' },
        db: { get: unused, batch: unused },
    })
}

// The secret would be in the log, and nobody would see the mistake
test.each<[string, AuditConfig]>([
    ['redact', { redact: ['token', 'tokn'] }],
    ['redactRecord', { redactRecord: () => ['tokn'] }],
    ['label', { label: ['title', 'tokn'] }],
])('a field name in %s that the record does not have is an error', async (_option, config) => {
    await expect(change(config)).rejects.toThrow(/widgets\/parts.*tokn/)
})

test('a field that is null is no error', async () => {
    await expect(change({ label: 'title', redact: ['token'] })).rejects.toThrow('the hook used db')
})
