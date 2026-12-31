// The setting of the time of the audit log: its values, its name, and that only an owner writes it. The rules of
// `core/settings` let each admin write, and a shorter time deletes entries of the log, also those about that admin.

import { type Caller, hooks, type ReadDb, reject } from 'ferrobase:server'
import { AUDIT_TIME, isAuditTime } from '@tinycld/core/shared/internal/lib/audit-time'

interface SettingRow {
    app?: unknown
    name?: unknown
    value?: unknown
}

const isTimeRow = (row: SettingRow | null) =>
    row?.app === AUDIT_TIME.app && row.name === AUDIT_TIME.name

function check(row: SettingRow) {
    if (isTimeRow(row) && !isAuditTime(row.value)) {
        throw reject('bad_audit_time', 'Choose 90 days, 1 year, 3 years or never.', {
            field: 'value',
        })
    }
}

hooks.before('core/settings', 'create', ({ record }) => check(record))

hooks.before('core/settings', 'update', ({ record, old }) => {
    // A rename gives the default back, which deletes more
    if (isTimeRow(old) && !isTimeRow(record)) {
        throw reject('bad_audit_time', 'The setting of the audit log keeps its name.', {
            field: record.app === old.app ? 'name' : 'app',
        })
    }
    check(record)
})

/**
 * The role of the row now, not of the sign-in. In an impersonation session the writer is not this user, but the person
 * who manages the server, who can be no owner.
 */
async function requireOwner(db: ReadDb, user: Caller) {
    if (user.session.kind !== 'impersonation') {
        const account = await db.get('users', user.id, { fields: ['role'] })
        if (account?.role === 'owner') return
    }
    throw reject('owner_only', 'Only an owner can change how long the audit log keeps its entries.')
}

// Guards and not `before` hooks: a write of a user runs them, and a write of server code with full authority does not
hooks.guard('core/settings', 'create', async ({ user, values, db }) => {
    if (isTimeRow(values)) await requireOwner(db, user)
})

// An update has only the sent fields, so the row after the write is both together
hooks.guard('core/settings', 'update', async ({ user, values, old, db }) => {
    if (isTimeRow(old) || isTimeRow({ ...old, ...values })) await requireOwner(db, user)
})
