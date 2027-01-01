import { type AdminDb, cron, hooks, jobs, type ReadDb, reject, type Tx } from 'ferrobase:server'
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

type Membership = Readonly<{ id: string; group_id: string; user: string }>

const ID_DIGITS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The time in ms that the first 10 characters of a ULID hold. */
const timeOfId = (id: string) =>
    Array.from(id.slice(0, 10)).reduce((time, digit) => time * 32 + ID_DIGITS.indexOf(digit), 0)

/**
 * Deletes each membership of these users, and writes its entry of the audit log in the same write. `auditCollection`
 * writes no entry here: a write of an `after` hook and of a job has no user. The entry names no person, because
 * Ferrobase gives no hook the person who changed a role. The list of sign-in events names that person.
 *
 * Full authority: it skips the rules of `group_members`, which let only a manager delete a row. This is safe: it deletes
 * only the rows of users whose role is or became guest, and a guest is in no group.
 */
async function removeRows(db: Tx, rows: readonly Membership[]): Promise<void> {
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

/**
 * The rows that were there at `time`. A row has no time of its own, so its last entry in the audit log tells it, by the
 * clock of the server. A row that server code wrote has no entry: then it is the time in the id.
 *
 * The job for old entries of the log also leaves a row with no entry (`old-audit.ts`), and such a row is older than each
 * role change that this hook still works on. A time of the future in its id shows it: no server code makes one.
 */
async function rowsBefore(db: Tx, rows: readonly Membership[], time: number) {
    const entries = await db.aggregate('core/audit_logs', {
        where: {
            resource_type: { _eq: 'group_members' },
            resource_id: { _in: rows.map(({ id }) => id) },
        },
        groupBy: ['resource_id'],
        measures: [{ fn: 'max', field: 'created', as: 'last' }],
    })
    const written = new Map(entries.map(({ group: [id], values }) => [id, Number(values.last)]))
    const now = Date.now()
    return rows.filter(({ id }) => {
        const last = written.get(id)
        if (last !== undefined) return last <= time
        const made = timeOfId(id)
        return made <= time || made > now
    })
}

/**
 * Deletes those memberships of these users that `choose` gives, `PART` rows in one write. It takes at most `PART` users. A
 * run again deletes what is left.
 */
async function removeInParts(
    db: AdminDb,
    userIds: readonly string[],
    choose: (tx: Tx, rows: readonly Membership[]) => Promise<readonly Membership[]>
) {
    const removeAfter = (last: string) =>
        db.transaction(async tx => {
            const rows = await tx.find('group_members', {
                where: { user: { _in: [...userIds] }, id: { _gt: last } },
                orderBy: [{ field: 'id', direction: 'asc' }],
                fields: ['group_id', 'user'],
                limit: PART,
            })
            const end = rows.at(-1)
            if (end === undefined) return null
            await removeRows(tx, await choose(tx, rows))
            return end.id
        })
    for (let last: string | null = ''; last !== null; ) last = await removeAfter(last)
}

/** The rows of those users who are guests now. */
async function rowsOfGuests(db: Tx, rows: readonly Membership[]) {
    const guests = await db.find('users', {
        where: { id: { _in: [...new Set(rows.map(({ user }) => user))] }, role: { _eq: 'guest' } },
        fields: ['role'],
        // `rows` is one part
        limit: PART,
    })
    const ids = new Set(guests.map(({ id }) => id))
    return rows.filter(({ user }) => ids.has(user))
}

/**
 * A run can come some minutes after the role change. A person who is a member again by then loses the memberships from
 * before the change, and keeps the new ones.
 */
hooks.after('users', 'update', async ({ record, old, run, db }) => {
    if (old.role === 'guest' || record.role !== 'guest') return
    await removeInParts(db, [record.id], async (tx, rows) => {
        const ofGuest = await rowsOfGuests(tx, rows)
        return ofGuest.length > 0 ? ofGuest : rowsBefore(tx, rows, run.committedAt)
    })
})

// The last attempt of an `after` hook can fail, and the command line with no server and raw SQL run none
jobs.define(SWEEP_JOB, async ({ db }) => {
    for await (const ids of idPartsOf(db, 'users', { role: { _eq: 'guest' } })) {
        for (let start = 0; start < ids.length; start += PART) {
            await removeInParts(db, ids.slice(start, start + PART), rowsOfGuests)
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
    const account = await db.get('users', userId, { fields: ['role'] })
    if (account?.role !== 'guest') return
    throw reject('guest_in_group', 'A guest cannot be in a group.', { field: 'user' })
}

hooks.before('group_members', 'create', ({ record, db }) => refuseGuest(record.user, db))
hooks.before('group_members', 'update', ({ record, old, db }) => {
    if (record.user !== old.user) return refuseGuest(record.user, db)
})
