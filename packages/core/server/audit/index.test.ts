import {
    type AuditConfig,
    type AuditHooks,
    auditCollection,
    auditEvent,
} from '@tinycld/core/server/audit'
import { expect, test, vi } from 'vitest'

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
        user: { id: 'u', session: { kind: 'user' } },
        db: { get: unused, find: unused, batch: unused },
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

// The entry would be lost, and nobody would see it. `org-audit.test.ts` has the refusal of a second entry.
test.each([
    ['a conflict of another field', { code: 'conflict', field: 'entry' }],
    ['a conflict with no field', { code: 'conflict' }],
    ['another error of the key', { code: 'invalid_row', field: 'event_key' }],
])('an event passes on %s', async (_name, details) => {
    const error = Object.assign(new Error('refused'), details)
    const db = { get: () => Promise.resolve(null), batch: () => Promise.reject(error) }
    const event = {
        key: '1:7',
        verb: 'closed',
        resourceType: 'widgets/parts',
        resourceId: '1',
        actor: null,
        via: null,
    }
    await expect(auditEvent(db, event)).rejects.toBe(error)
})

// A package whose own code writes the entry of a rule action names the rule, as `auditCollection` does
test('an event of a rule action has `via` `rule` and the rule', async () => {
    const batch = vi.fn(() => Promise.resolve())
    await auditEvent(
        { get: () => Promise.resolve({ name: 'Ada' }), batch },
        {
            key: '1:7',
            verb: 'moved',
            resourceType: 'widgets/parts',
            resourceId: '1',
            actor: 'u',
            via: 'rule',
            metadata: { rule: 'r' },
        }
    )
    expect(batch).toHaveBeenCalledWith([
        {
            create: 'core/audit_logs',
            record: expect.objectContaining({ actor: 'u', via: 'rule', metadata: { rule: 'r' } }),
        },
    ])
})

test('a field that is null is no error', async () => {
    await expect(change({ label: 'title', redact: ['token'] })).rejects.toThrow('the hook used db')
})
