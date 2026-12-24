// What happens to the saved reports of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of
// it.

import { type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'

/** The most values that `_in` takes. */
const MOST_VALUES = 100
/** The most rows that `find` gives. With no limit, it fails above this number. */
const PAGE = 10_000
/** The most groups that an aggregate gives. */
const MOST_GROUPS = 1_000
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const BY_ID = [{ field: 'id', direction: 'asc' }] as const

const OWN_ACCOUNT =
    'You own published reports, and no admin can take them. Ask an owner to remove your account.'
const OTHER_PERSON = 'This user owns published reports. Choose a person who takes them.'
/**
 * The most published and shipped reports that a delete with no new owner moves. All offboard hooks have 5 s together.
 * Measured with small specs: 10,000 took 2.3 s, 15,000 took 4.2 s, 20,000 failed. A server can be slower.
 */
const MOST_MOVED = 5_000
const OWN_TOO_MANY =
    'You own more than 5,000 published reports. Ask an owner to remove your account.'
const OTHER_TOO_MANY =
    'This user owns more than 5,000 published reports. Choose a person who takes them.'

type Context = Pick<OffboardContext, 'user' | 'to' | 'actor' | 'self' | 'db'>

/**
 * Who takes the published and the shipped reports when there is no new owner: the actor, when that is another person who
 * is a live owner or admin. Else the first live owner or admin who is not the leaver: an owner before an admin, then the
 * oldest account, then the id. A user has no date of creation, and an id starts with the time at which it was made, so
 * the order of the ids gives both. The id of a seeded user has a fixed time.
 *
 * An invited owner or admin is live: server code cannot read the invite state, and Ferrobase counts such a user as live.
 */
async function heirOf({ user, actor, self, db }: Context): Promise<string | null> {
    if (actor !== null && !self) {
        const row = await db.get('users', actor.id)
        if (row !== null && !row.disabled && !row.deleted && isManager({ role: row.role ?? '' })) {
            return row.id
        }
    }
    for (const role of ['owner', 'admin'] as const) {
        const [first] = await db.find('users', {
            where: {
                role: { _eq: role },
                disabled: { _eq: false },
                deleted: { _eq: false },
                id: { _neq: user.id },
            },
            orderBy: [{ field: 'id', direction: 'asc' }],
            limit: 1,
        })
        if (first !== undefined) return first.id
    }
    return null
}

/** Each direct share of `userId`, in pages by id. */
async function sharesOfUser(userId: string, db: Tx) {
    const shares: { id: string; report: string | undefined }[] = []
    let after = ''
    for (;;) {
        const found = await db.find('core/report_shares', {
            where: { user: { _eq: userId }, id: { _gt: after } },
            orderBy: BY_ID,
            limit: PAGE,
        })
        shares.push(...found.map(({ id, report }) => ({ id, report })))
        const last = found.at(-1)
        if (found.length < PAGE || last === undefined) return shares
        after = last.id
    }
}

/** The direct shares of `userId` on the reports of `reportIds`. */
async function directShares(userId: string, reportIds: ReadonlySet<string>, db: Tx) {
    const shares = await sharesOfUser(userId, db)
    // The types of a record give each field as absent too
    return shares.filter(({ report }) => report !== undefined && reportIds.has(report))
}

/** The reports of `userId` among those that the user has a direct share of. Ownership covers such a share. */
async function ownedOfShared(userId: string, db: Tx): Promise<ReadonlySet<string>> {
    const shares = await sharesOfUser(userId, db)
    const ids = shares.flatMap(({ report }) => report ?? [])
    const owned = new Set<string>()
    for (let start = 0; start < ids.length; start += MOST_VALUES) {
        // Groups by id, not rows: a row has its spec
        const groups = await db.aggregate('core/reports', {
            where: { id: { _in: ids.slice(start, start + MOST_VALUES) }, owner: { _eq: userId } },
            groupBy: ['id'],
            measures: [{ fn: 'count', as: 'reports' }],
        })
        for (const { group } of groups) owned.add(String(group[0]))
    }
    return owned
}

/** A published or a shipped report. A shipped key that is null or empty is none. */
const OPEN = { _or: [{ published: { _eq: true } }, { shipped_key: { _neq: '' } }] }

/** The count of the reports of `userId`, or of the published and shipped ones, with no row in memory. */
async function countOwned(userId: string, db: Tx, isOpenOnly = false) {
    const [all] = await db.aggregate('core/reports', {
        where: { owner: { _eq: userId }, ...(isOpenOnly ? OPEN : {}) },
        measures: [{ fn: 'count', as: 'reports' }],
    })
    return Number(all?.values.reports ?? 0)
}

/**
 * The ids of the published and the shipped reports of `userId`, with no row in memory. An aggregate gives at most
 * `MOST_GROUPS` groups and has no pages, so a range of ids with more reports is split at the next character. An id is
 * a ULID.
 */
async function openReports(userId: string, db: Tx) {
    const open: string[] = []

    async function under(prefix: string) {
        const where = {
            owner: { _eq: userId },
            id: { _gte: prefix.padEnd(ID_LENGTH, '0'), _lte: prefix.padEnd(ID_LENGTH, 'Z') },
            ...OPEN,
        }
        const [all] = await db.aggregate('core/reports', {
            where,
            measures: [
                { fn: 'count', as: 'reports' },
                { fn: 'min', field: 'id', as: 'first' },
                { fn: 'max', field: 'id', as: 'last' },
            ],
        })
        const count = Number(all?.values.reports ?? 0)
        if (count === 0) return
        if (count <= MOST_GROUPS) {
            const groups = await db.aggregate('core/reports', {
                where,
                groupBy: ['id'],
                measures: [{ fn: 'count', as: 'reports' }],
            })
            open.push(...groups.map(({ group }) => String(group[0])))
            return
        }
        // Each id of the range starts as the first and the last id both do
        const first = String(all?.values.first)
        const last = String(all?.values.last)
        let shared = 0
        while (first[shared] === last[shared]) shared += 1
        for (const next of ID_CHARACTERS) await under(first.slice(0, shared) + next)
    }

    await under('')
    return open
}

/**
 * The published and shipped reports of a leaver with no new owner go to an heir. The others stay with the leaver.
 */
async function handOver(context: Context) {
    const { user, self, db } = context
    const owned = await countOwned(user.id, db)
    // A shipped report is never removed: the next start would make it again, published
    const openCount = await countOwned(user.id, db, true)
    const draftsKept = owned - openCount
    if (openCount === 0) return { heir: null, moved: new Set<string>(), draftsKept }
    const heir = await heirOf(context)
    if (heir === null) throw reject('reports_need_owner', self ? OWN_ACCOUNT : OTHER_PERSON)
    // Refused here, before a write: the writes of more reports can pass the time limit, and that failure has no reason
    if (openCount > MOST_MOVED) {
        throw reject('too_many_reports', self ? OWN_TOO_MANY : OTHER_TOO_MANY)
    }
    const open = await openReports(user.id, db)
    // One row in each batch: a batch holds its rows in memory, and `Tx` has no update by a filter. A delete with a new
    // owner does not come here, so it has no bound
    for (const id of open) {
        await db.batch([{ update: 'core/reports', id, set: { owner: heir } }])
    }
    return { heir, moved: new Set(open), draftsKept }
}

/**
 * Call it in the `hooks.offboard` of core, which gives its counts back. It is a part of the transaction of the delete.
 *
 * - With a new owner, the mark `offboard: 'reassign'` of the schema has moved each report before this call. Ferrobase
 *   counts them, so `reportsMoved` is 0.
 * - With no new owner, see `handOver`. It refuses the delete when a report needs an heir and there is none.
 * - The direct share that ownership now covers goes, and each direct share of the leaver. Shares of groups stay.
 */
export async function offboardReports(context: Context) {
    const { user, to, db } = context
    const { heir, moved, draftsKept } =
        to === null
            ? await handOver(context)
            : { heir: to.id, moved: await ownedOfShared(to.id, db), draftsKept: 0 }
    const covered = heir === null ? [] : await directShares(heir, moved, db)
    const ofLeaver = await sharesOfUser(user.id, db)
    const removed = [...covered, ...ofLeaver]
    await db.batch(removed.map(({ id }) => ({ delete: 'core/report_shares', id })))
    return {
        reportsMoved: to === null ? moved.size : 0,
        reportSharesRemoved: removed.length,
        draftsKept,
    }
}
