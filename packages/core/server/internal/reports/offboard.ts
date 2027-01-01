// What happens to the saved reports of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of
// it.

import { log, type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { removerOf, SERVER_MANAGER } from '@tinycld/core/server/internal/offboard/remover'
import {
    afterSharesRemoved,
    startDraftRemoval,
    unsharedDrafts,
} from '@tinycld/core/server/internal/reports/drafts'

/**
 * The most published and shipped reports that a delete with no new owner moves. All offboard hooks have 5 s together, and a
 * server can be slow. Below the 10,000 rows that `find` gives.
 */
const MOST_MOVED = 3_000
/** The most values that `_in` takes. */
const MOST_VALUES = 100
/** The most rows that `find` gives. With no limit, it fails above this number. */
const PAGE = 10_000
/** The shares that go before the next look at the time. */
const SHARES_PART = 1_000
const BY_ID = [{ field: 'id', direction: 'asc' }] as const

// The refusal comes only when there is no other owner or admin, so nobody in the organization can remove the account
const OWN_ACCOUNT = `You own published reports, and no admin can take them. Ask ${SERVER_MANAGER} to remove your account.`
const OTHER_PERSON = 'This user owns published reports. Choose a person who takes them.'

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
            fields: ['id'],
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
            fields: ['report'],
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
        const found = await db.find('core/reports', {
            where: { id: { _in: ids.slice(start, start + MOST_VALUES) }, owner: { _eq: userId } },
            fields: ['id'],
            limit: MOST_VALUES,
        })
        for (const { id } of found) owned.add(id)
        deadline.check()
    }
    return owned
}

/** A published or a shipped report. A shipped key that is null or empty is none. */
const OPEN = { _or: [{ published: { _eq: true } }, { shipped_key: { _neq: '' } }] }

async function countOf(userId: string, db: Tx, filter: typeof OPEN | Record<string, never> = {}) {
    const [all] = await db.aggregate('core/reports', {
        where: { owner: { _eq: userId }, ...filter },
        measures: [{ fn: 'count', as: 'reports' }],
    })
    return Number(all?.values.reports ?? 0)
}

/** The refusal of a delete with no new owner. `remover` is who can remove the own account, and null for another person. */
const tooManyToMove = (remover: string | null) =>
    reject(
        'too_many_reports',
        remover === null
            ? 'The published reports of this user are too many to move at once. Choose a person who takes them.'
            : `Your published reports are too many to move at once. Ask ${remover} to remove your account.`
    )

/**
 * The published and shipped reports of a leaver with no new owner go to an heir. The others are the drafts. It
 * writes nothing: it refuses, or gives the heir and the ids for `moveEach`.
 */
async function planMoves(context: Context) {
    const { user, self, db, deadline } = context
    // A shipped report is never removed: the next start would make it again, published
    const toMove = await countOf(user.id, db, OPEN)
    const draftsKept = (await countOf(user.id, db)) - toMove
    deadline.check()
    if (toMove === 0) return { heir: null, open: [], draftsKept }
    const heir = await heirOf(context)
    if (heir === null) throw reject('reports_need_owner', self ? OWN_ACCOUNT : OTHER_PERSON)
    // The writes of more reports can pass the time limit, and then the work is for nothing
    if (toMove > MOST_MOVED) throw tooManyToMove(self ? await removerOf(user.id, db) : null)
    const open = await db.find('core/reports', {
        where: { owner: { _eq: user.id }, ...OPEN },
        fields: ['id'],
        // `toMove` counted them in this transaction
        limit: MOST_MOVED,
    })
    deadline.check()
    return { heir, open: open.map(({ id }) => id), draftsKept }
}

/** One row in each batch, so the time is seen after each one. `Tx` has no update by a filter. */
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
 * - `to` is never a guest: core's `hooks.offboard` refuses one before this call.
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
    const ofLeaver = await sharesOfUser(user.id, context)
    const removed = [...covered, ...ofLeaver]
    return async () => {
        if (heir !== null) await moveEach(open, heir, context)
        // In parts: past the 5 s, Ferrobase ends the hook, and that failure has no reason for the user
        for (let start = 0; start < removed.length; start += SHARES_PART) {
            const part = removed.slice(start, start + SHARES_PART)
            await db.batch(part.map(({ id }) => ({ delete: 'core/report_shares', id })))
            deadline.check()
        }
        const lost = ofLeaver.flatMap(({ report }) => report ?? [])
        // Ferrobase refuses a removal in a session of a token or of an impersonation, so there is no `via`
        await afterSharesRemoved(lost, { actor: actor?.id ?? null, via: null })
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
