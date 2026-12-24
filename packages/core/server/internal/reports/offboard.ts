// What happens to the saved reports of a user who is deleted. "What offboard may delete" in CONVERSION.md is the rule of
// it.

import { type BatchOperation, type OffboardContext, reject, type Tx } from 'ferrobase:server'
import { isManager } from '@tinycld/core/server/internal/automation/owner'

/** The most values that `_in` takes. */
const MOST_VALUES = 100
/** The most rows that `find` gives. With no limit, it fails above this number. */
const PAGE = 10_000
/**
 * The most reports that a function holds at one time: a row has its spec, which can be 1 MiB, and the hooks of a delete
 * have 128 MiB. A spec of small objects takes the most memory. With a 1 MiB spec of that form, a page or a batch of 2
 * rows does not fit (measured: the delete fails), so it is 1 row.
 */
const REPORT_PAGE = 1
const BY_ID = [{ field: 'id', direction: 'asc' }] as const

const OWN_ACCOUNT =
    'You own published reports, and no admin can take them. Ask an owner to remove your account.'
const OTHER_PERSON = 'This user owns published reports. Choose a person who takes them.'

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

/**
 * What `keep` takes of each row of a query, in pages of `size` rows by id. `page` gives the rows with an id above
 * `after`, the lowest first. Only one page of rows is in memory at a time.
 */
async function everyRow<T extends { id: string }, K>(
    size: number,
    page: (after: string) => Promise<T[]>,
    keep: (row: T) => K
) {
    const kept: K[] = []
    let after = ''
    for (;;) {
        const found = await page(after)
        for (const row of found) kept.push(keep(row))
        const last = found.at(-1)
        if (found.length < size || last === undefined) return kept
        after = last.id
    }
}

function sharesOfUser(userId: string, db: Tx) {
    return everyRow(
        PAGE,
        after =>
            db.find('core/report_shares', {
                where: { user: { _eq: userId }, id: { _gt: after } },
                orderBy: BY_ID,
                limit: PAGE,
            }),
        ({ id, report }) => ({ id, report })
    )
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

/** The count of the reports of `userId`, with no row in memory. */
async function countOwned(userId: string, db: Tx) {
    const [all] = await db.aggregate('core/reports', {
        where: { owner: { _eq: userId } },
        measures: [{ fn: 'count', as: 'reports' }],
    })
    return Number(all?.values.reports ?? 0)
}

/** The ids of the published and the shipped reports of `userId`. A shipped key that is null or empty is none. */
function openReports(userId: string, db: Tx) {
    return everyRow(
        REPORT_PAGE,
        after =>
            db.find('core/reports', {
                where: {
                    owner: { _eq: userId },
                    id: { _gt: after },
                    _or: [{ published: { _eq: true } }, { shipped_key: { _neq: '' } }],
                },
                orderBy: BY_ID,
                limit: REPORT_PAGE,
            }),
        ({ id }) => id
    )
}

/**
 * The published and shipped reports of a leaver with no new owner go to an heir. The others stay with the leaver.
 */
async function handOver(context: Context) {
    const { user, self, db } = context
    const owned = await countOwned(user.id, db)
    // A shipped report is never removed: the next start would make it again, published
    const open = await openReports(user.id, db)
    const draftsKept = owned - open.length
    if (open.length === 0) return { heir: null, moved: new Set<string>(), draftsKept }
    const heir = await heirOf(context)
    if (heir === null) throw reject('reports_need_owner', self ? OWN_ACCOUNT : OTHER_PERSON)
    // A batch holds each row that it changes in memory, so it is as small as a page
    for (let start = 0; start < open.length; start += REPORT_PAGE) {
        await db.batch(
            open
                .slice(start, start + REPORT_PAGE)
                .map((id): BatchOperation => ({ update: 'core/reports', id, set: { owner: heir } }))
        )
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
