// What happens to the saved reports of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of
// it.

import { log, type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { removerOf, SERVER_MANAGER } from '@tinycld/core/server/internal/offboard/remover'
import { startDraftRemoval, unsharedDrafts } from '@tinycld/core/server/internal/reports/drafts'
import { isTooMuchToMove } from '@tinycld/core/server/internal/reports/move-bound'

/** The most values that `_in` takes. */
const MOST_VALUES = 100
/** The most rows that `find` gives. With no limit, it fails above this number. */
const PAGE = 10_000
/** The shares that go before the next look at the time. */
const SHARES_PART = 1_000
/** The most groups that an aggregate gives. */
const MOST_GROUPS = 1_000
const ID_LENGTH = 26
const ID_CHARACTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
const BY_ID = [{ field: 'id', direction: 'asc' }] as const

// The refusal comes only when there is no other owner or admin, so nobody in the organization can remove the account
const OWN_ACCOUNT = `You own published reports, and no admin can take them. Ask ${SERVER_MANAGER} to remove your account.`
const OTHER_PERSON = 'This user owns published reports. Choose a person who takes them.'
const MIB = 1024 * 1024
/**
 * The most bytes of the definitions of all reports, also the drafts, that go to a new owner. Ferrobase has no limit there,
 * and 20 MiB of small objects cost 3.4 GiB of memory of the server. A leaver with a shipped report has no bound: see
 * `transferOf`.
 */
const MOST_REASSIGNED = 20 * MIB

interface Context extends Pick<OffboardContext, 'user' | 'to' | 'actor' | 'self' | 'db'> {
    deadline: OffboardDeadline
}
type Work = Pick<Context, 'db' | 'deadline'>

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
async function sharesOfUser(userId: string, { db, deadline }: Work) {
    const shares: { id: string; report: string | undefined }[] = []
    let after = ''
    for (;;) {
        const found = await db.find('core/report_shares', {
            where: { user: { _eq: userId }, id: { _gt: after } },
            orderBy: BY_ID,
            limit: PAGE,
        })
        deadline.check()
        shares.push(...found.map(({ id, report }) => ({ id, report })))
        const last = found.at(-1)
        if (found.length < PAGE || last === undefined) return shares
        after = last.id
    }
}

/** The direct shares of `userId` on the reports of `reportIds`. */
async function directShares(userId: string, reportIds: ReadonlySet<string>, work: Work) {
    const shares = await sharesOfUser(userId, work)
    // The types of a record give each field as absent too
    return shares.filter(({ report }) => report !== undefined && reportIds.has(report))
}

/** The reports of `userId` among those that the user has a direct share of. Ownership covers such a share. */
async function ownedOfShared(userId: string, work: Work): Promise<ReadonlySet<string>> {
    const { db, deadline } = work
    const shares = await sharesOfUser(userId, work)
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
        deadline.check()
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
 * do not move.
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
            : 'The reports of this user are too large to move at once. Remove the user with no new owner. The drafts that are not shared are then deleted.'
    )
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
async function openReports(userId: string, { db, deadline }: Work) {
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
        deadline.check()
        const count = Number(all?.values.reports ?? 0)
        if (count === 0) return
        if (count <= MOST_GROUPS) {
            const groups = await db.aggregate('core/reports', {
                where,
                groupBy: ['id'],
                measures: [{ fn: 'count', as: 'reports' }],
            })
            deadline.check()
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
 * The published and shipped reports of a leaver with no new owner go to an heir. The others are the drafts. It
 * writes nothing: it refuses, or gives the heir and the ids for `moveEach`.
 */
async function planMoves(context: Context) {
    const { user, self, db, deadline } = context
    const all = await ownedBy(user.id, db)
    // A shipped report is never removed: the next start would make it again, published
    const toMove = await ownedBy(user.id, db, OPEN)
    deadline.check()
    const draftsKept = all.count - toMove.count
    if (toMove.count === 0) return { heir: null, open: [], draftsKept }
    const heir = await heirOf(context)
    if (heir === null) throw reject('reports_need_owner', self ? OWN_ACCOUNT : OTHER_PERSON)
    // The writes of more reports can pass the time limit, and then the work is for nothing
    if (isTooMuchToMove(toMove)) {
        const { isPossible } = await transferOf(user.id, db)
        throw tooManyToMove(self ? await removerOf(user.id, db) : null, isPossible)
    }
    return { heir, open: await openReports(user.id, context), draftsKept }
}

/** One row in each batch: a batch holds its rows in memory, and `Tx` has no update by a filter. */
async function moveEach(open: string[], heir: string, { db, deadline }: Work) {
    for (const [index, id] of open.entries()) {
        await db.batch([{ update: 'core/reports', id, set: { owner: heir } }])
        if (deadline.left() === 0) {
            // The refusal is the same for each part of core, so only this line says that it came at the reports
            log.warn('reports.offboard', 'the reports did not move in time', {
                moved: index + 1,
                reports: open.length,
            })
        }
        // The refusal takes back each move, because it ends the transaction
        deadline.check()
    }
}

/**
 * Call it in the `hooks.offboard` of core. It checks and reads, with no write, and gives the function that does the writes
 * and gives the counts. Both are a part of the transaction of the delete.
 *
 * - With a new owner, the mark `offboard: 'reassign'` of the schema has moved each report before this call. Ferrobase
 *   counts them, so `reportsMoved` is 0.
 * - With no new owner, see `planMoves`. It refuses the delete when a report needs an heir and there is none. The drafts
 *   with no share are deleted: see `drafts.ts`.
 * - The direct share that ownership now covers goes, and each direct share of the leaver. Shares of groups stay.
 * - A guest gets the reports as a member does (owner decision, 2026-12-24).
 *
 * When the time of all parts of core ends, `deadline` refuses the delete.
 */
export async function offboardReports(context: Context) {
    const { user, to, actor, db, deadline } = context
    const { heir, open, draftsKept } =
        to === null ? await planMoves(context) : { heir: to.id, open: [], draftsKept: 0 }
    // Before the writes, which remove shares: a draft with a share stays
    const drafts = draftsKept === 0 ? [] : await unsharedDrafts(db, user.id, () => deadline.check())
    const ofHeir = to === null ? new Set(open) : await ownedOfShared(to.id, context)
    const covered = heir === null ? [] : await directShares(heir, ofHeir, context)
    const removed = [...covered, ...(await sharesOfUser(user.id, context))]
    return async () => {
        if (heir !== null) await moveEach(open, heir, context)
        // In parts: past the 5 s, Ferrobase ends the hook, and that failure has no reason for the user
        for (let start = 0; start < removed.length; start += SHARES_PART) {
            const part = removed.slice(start, start + SHARES_PART)
            await db.batch(part.map(({ id }) => ({ delete: 'core/report_shares', id })))
            deadline.check()
        }
        const removal = { user: user.id, actor: actor?.id ?? null, drafts, deadline }
        await startDraftRemoval(db, removal)
        deadline.check()
        return {
            reportsMoved: open.length,
            reportSharesRemoved: removed.length,
            draftsKept: draftsKept - drafts.length,
            // All of them, also those that the job deletes: nobody can open one from the commit on
            draftsRemoved: drafts.length,
        }
    }
}
