import { type AdminDb, cron, hooks, jobs, type ReadDb, reject } from 'ferrobase:server'
import { cutLabel } from '@tinycld/core/server/internal/audit/cut'
import { snapshotOf } from '@tinycld/core/server/internal/audit/diff'
import { idPartsOf } from '@tinycld/core/server/internal/ids'
import { membershipLabels } from '@tinycld/core/server/internal/org/audit'

// A guest is in no group. The access rules give a guest nothing from a group at once (`throughGroup` in
// `schema/through-group.ts`). The code here deletes the membership rows after that: Ferrobase runs no hook in the
// transaction of a role change.

/** The most memberships of one write, and guests of one read. */
const PART = 100
const SWEEP_JOB = 'core.guest-groups'

/**
 * Deletes each membership of these users, and writes its entry of the audit log in the same write. `auditCollection`
 * writes no entry here: a write of an `after` hook and of a job has no user. The entry names no person, because
 * Ferrobase gives no hook the person who changed a role. The list of sign-in events names that person.
 *
 * Full authority: it skips the rules of `group_members`, which let only a manager delete a row. This is safe: it deletes
 * only the rows of users whose role is or became guest, and a guest is in no group.
 */
async function removeMemberships(db: AdminDb, userIds: readonly string[]) {
    for (;;) {
        const rows = await db.find('group_members', {
            where: { user: { _in: [...userIds] } },
            limit: PART,
        })
        if (rows.length === 0) return
        const labels = await membershipLabels(rows, db)
        const shared = {
            actor: null,
            actor_name: null,
            verb: 'deleted',
            resource_type: 'group_members',
            metadata: { reason: 'guest' },
            created: Date.now(),
        }
        await db.batch([
            ...rows.map(({ id }) => ({ delete: 'group_members' as const, id })),
            ...rows.map((row, index) => ({
                create: 'core/audit_logs' as const,
                record: {
                    ...shared,
                    resource_id: row.id,
                    resource_label: cutLabel(labels[index] ?? null),
                    snapshot: snapshotOf(row, [], []),
                },
            })),
        ])
    }
}

// The roles of the event, and not of now: a person who is a member again at once must not keep the old memberships
hooks.after('users', 'update', async ({ record, old, db }) => {
    if (old.role === 'guest' || record.role !== 'guest') return
    await removeMemberships(db, [record.id])
})

// An `after` hook can be lost, and the command line with no server and raw SQL run none
jobs.define(SWEEP_JOB, async ({ db }) => {
    for await (const ids of idPartsOf(db, 'users', { role: { _eq: 'guest' } })) {
        for (let start = 0; start < ids.length; start += PART) {
            await removeMemberships(db, ids.slice(start, start + PART))
        }
    }
})
cron.schedule(SWEEP_JOB, '*/5 * * * *', SWEEP_JOB, { payload: {} })

/**
 * The read is in the transaction of the write, so a change of the role cannot come between them.
 *
 * Full authority: it skips the read rule of `users.role`. This is safe: the role only refuses the write, and each user
 * who can write a membership is a manager or server code.
 */
async function refuseGuest(userId: string, db: ReadDb) {
    const account = await db.get('users', userId)
    if (account?.role !== 'guest') return
    throw reject('guest_in_group', 'A guest cannot be in a group.', { field: 'user' })
}

hooks.before('group_members', 'create', ({ record, db }) => refuseGuest(record.user, db))
hooks.before('group_members', 'update', ({ record, old, db }) => {
    if (record.user !== old.user) return refuseGuest(record.user, db)
})
