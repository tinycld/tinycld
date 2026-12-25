import { hooks } from 'ferrobase:server'
import { type AuditHookDb, auditCollection, findNamed } from '@tinycld/core/server/audit'

const SECRET = /secret|token|password/i

const idsOf = (records: readonly Record<string, unknown>[], field: string) =>
    records.map(record => String(record[field]))

const labelOf = (parts: (string | undefined)[]) => parts.filter(Boolean).join(': ') || null

auditCollection({ hooks }, 'core/labels', {
    label: 'name',
    // Only its user reads a personal label, and each manager reads the log
    redactRecord: ({ scope }) => (scope === 'personal' ? ['name'] : []),
})
auditCollection({ hooks }, 'core/settings', {
    label: ['app', 'name'],
    redactRecord: ({ app, name }) => (SECRET.test(`${app} ${name}`) ? ['value'] : []),
    jsonFields: ['value'],
})
auditCollection({ hooks }, 'core/org_pkg_access', {
    typeName: 'Access to an app',
    async labelRecords(records, db) {
        const people = await findNamed(db, 'users', idsOf(records, 'user'))
        return records.map(({ user, pkg }) => labelOf([people.get(String(user)), String(pkg)]))
    },
})
auditCollection({ hooks }, 'user_groups', { label: 'name' })
/** "Group: Person" for each membership. A group that this write deletes has no name any more. */
export async function membershipLabels(
    records: readonly Record<string, unknown>[],
    db: AuditHookDb
) {
    const groups = await findNamed(db, 'user_groups', idsOf(records, 'group_id'))
    const people = await findNamed(db, 'users', idsOf(records, 'user'))
    return records.map(({ group_id, user }) =>
        labelOf([groups.get(String(group_id)), people.get(String(user))])
    )
}

// An owner or an admin sees each group and each user
auditCollection({ hooks }, 'group_members', {
    typeName: 'Member of a group',
    labelRecords: membershipLabels,
})
auditCollection({ hooks }, 'core/rules', {
    label: 'name',
    // Only its user reads a personal rule
    redactRecord: ({ scope }) =>
        scope === 'personal'
            ? ['name', 'trigger_ref', 'trigger_config', 'conditions', 'actions', 'size']
            : [],
})
