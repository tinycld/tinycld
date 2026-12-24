// What happens to the saved reports of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of
// it.

import { log, type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'
import { isTooMuchToMove } from '@tinycld/core/server/internal/reports/move-bound'

/** The most values that `_in` takes. */
const MOST_VALUES = 100
/** The most rows that `find` gives. With no limit, it fails above this number. */
const PAGE = 10_000
/** The most groups that an aggregate gives. */
const MOST_GROUPS = 1_000
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const BY_ID = [{ field: 'id', direction: 'asc' }] as const

const SERVER_MANAGER = 'the person who manages the server'
// The refusal comes only when there is no other owner or admin, so nobody in the organization can remove the account
const OWN_ACCOUNT = `You own published reports, and no admin can take them. Ask ${SERVER_MANAGER} to remove your account.`
const OTHER_PERSON = 'This user owns published reports. Choose a person who takes them.'
const MIB = 1024 * 1024
/**
 * The time for the work before the last move and for the moves, when a slow server needs more than the bound expects. The
 * rest of the 5 s is for the other offboard hooks and for the shares. Past the 5 s, Ferrobase ends the hook, and that
 * failure has no reason for the user. G118 makes a move cheap; look at this number again then.
 */
const MOST_MOVE_MS = 3_500
/**
 * The most bytes of the definitions of all reports, also the drafts, that go to a new owner. Ferrobase has no limit there,
 * and 20 MiB of small objects cost 3.4 GiB of memory of the server. A leaver with a shipped report has no bound: see
 * `transferOf`.
 */
const MOST_REASSIGNED = 20 * MIB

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

/** A shipped key that is null or empty is none. */
const SHIPPED = { shipped_key: { _neq: '' } }
/** A published or a shipped report. */
const OPEN = { _or: [{ published: { _eq: true } }, SHIPPED] }

type Filter = typeof SHIPPED | typeof OPEN | Record<string, never>

/** The count of the reports of `userId` and the bytes of their definitions, with no row in memory. */
async function ownedBy(userId: string, db: Tx, filter: Filter = {}) {
    const [all] = await db.aggregate('core/reports', {
        where: { owner: { _eq: userId }, ...filter },
        measures: [
            { fn: 'count', as: 'reports' },
            { fn: 'sum', field: 'spec_size', as: 'size' },
        ],
    })
    return { count: Number(all?.values.reports ?? 0), size: Number(all?.values.size ?? 0) }
}

/**
 * Whether the reports of `userId` can go to a new owner, and the bytes of their definitions.
 *
 * Nobody can delete a shipped report, and on a slow server the move of one can take too long. So with one shipped report a
 * new owner always works, with no bound. With none, an owner or an admin can delete each published report, and the drafts
 * stay with the leaver.
 */
async function transferOf(userId: string, db: Tx) {
    const { size } = await ownedBy(userId, db)
    if (size <= MOST_REASSIGNED) return { isPossible: true, isOverBound: false, size }
    const shipped = await ownedBy(userId, db, SHIPPED)
    return { isPossible: shipped.count > 0, isOverBound: true, size }
}

const tooMany = (message: string) => reject('too_many_reports', message)

/**
 * Call it in the `hooks.offboard.before` of core, because the mark `offboard: 'reassign'` moves the reports after it.
 * Refuses a new owner when the definitions are too large. Each text names a way that works for this user.
 */
export async function checkTransfer({ user, to, db }: Pick<Context, 'user' | 'to' | 'db'>) {
    if (to === null) return
    const { isPossible, isOverBound, size } = await transferOf(user.id, db)
    if (isPossible) {
        if (isOverBound) log.warn('reports.offboard', 'large reports go to a new owner', { size })
        return
    }
    throw tooMany(
        isTooMuchToMove(await ownedBy(user.id, db, OPEN))
            ? 'The reports of this user are too large to move at once. Delete published reports of this user, then remove the user with no new owner.'
            : 'The reports of this user are too large to move at once. Remove the user with no new owner. The drafts then stay with the removed user.'
    )
}

/**
 * Who can surely remove the account of `userId`. An owner removes neither another owner nor a person who manages the
 * server. `AccountAccessScreen.tsx` says the same.
 */
async function removerOf(userId: string, db: Tx) {
    const row = await db.get('users', userId)
    return row?.role === 'owner' || row?.superuser ? SERVER_MANAGER : 'an owner'
}

/** The refusal of a delete with no new owner. `remover` is who can remove the own account, and null for another person. */
function tooManyToMove(remover: string | null, isPossible: boolean) {
    if (remover !== null) {
        const way = isPossible
            ? `Ask ${remover} to remove your account.`
            : 'Delete some of them, then try again.'
        return tooMany(`Your published reports are too many or too large to move at once. ${way}`)
    }
    const way = isPossible
        ? 'Choose a person who takes them.'
        : 'Delete some of them, then try again.'
    return tooMany(
        `The published reports of this user are too many or too large to move at once. ${way}`
    )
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
async function handOver(context: Context, mostMs: number) {
    const start = Date.now()
    const { user, self, db } = context
    const all = await ownedBy(user.id, db)
    // A shipped report is never removed: the next start would make it again, published
    const toMove = await ownedBy(user.id, db, OPEN)
    const draftsKept = all.count - toMove.count
    if (toMove.count === 0) return { heir: null, moved: new Set<string>(), draftsKept }
    const heir = await heirOf(context)
    if (heir === null) throw reject('reports_need_owner', self ? OWN_ACCOUNT : OTHER_PERSON)
    // Read before the moves: a shipped report that moved is no more a report of the leaver
    const { isPossible } = await transferOf(user.id, db)
    const remover = self ? await removerOf(user.id, db) : null
    // Refused here, before a write: the writes of more reports can pass the time limit, and that failure has no reason
    if (isTooMuchToMove(toMove)) throw tooManyToMove(remover, isPossible)
    const open = await openReports(user.id, db)
    // One row in each batch: a batch holds its rows in memory, and `Tx` has no update by a filter
    for (const [index, id] of open.entries()) {
        await db.batch([{ update: 'core/reports', id, set: { owner: heir } }])
        const elapsedMs = Date.now() - start
        if (elapsedMs >= mostMs) {
            // The user sees the same refusal as for too many reports, so only this line says that the server was slow
            log.warn('reports.offboard', 'the reports did not move in time', {
                elapsedMs,
                moved: index + 1,
                reports: open.length,
            })
            // The refusal takes back each move, because it ends the transaction
            throw tooManyToMove(remover, isPossible)
        }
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
 *
 * `mostMs` is only for a test.
 */
export async function offboardReports(context: Context, mostMs = MOST_MOVE_MS) {
    const { user, to, db } = context
    const { heir, moved, draftsKept } =
        to === null
            ? await handOver(context, mostMs)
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
