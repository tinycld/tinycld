// The labels of the records of a package: see "Labels" in CONVERSION.md.
//
// The delete of a record only puts a job in the transaction. The number of the label rows of a record has no limit, and
// other people make them, so a hook that deletes them could make a permitted delete fail.

import type { Address, cron, Db, hooks, jobs, Tx } from 'ferrobase:server'

/** The package's own objects. */
export interface LabelServer {
    cron: Pick<typeof cron, 'schedule'>
    hooks: Pick<typeof hooks, 'beforeCommit'>
    jobs: Pick<typeof jobs, 'define' | 'enqueue'>
}

/** With no `ids`, the job looks at each record that has an assignment. */
interface LostLabels {
    collection: string
    /** Records that were deleted. */
    ids?: string[]
    /** The records up to this id are done. */
    after?: string
}

/** The server takes at most 100 values in one list of a filter. */
const MOST_IN_LIST = 100
/** The records of one job, so that its payload stays small. */
const IDS_PER_JOB = 1000
/** The rows that one transaction deletes. */
const DELETES = 200
/** The rows of one page of the check of all records. */
const PAGE = 500
/** Half of the 10 s that one run has. */
const RUN_BUDGET_MS = 5000

/** The reads of a collection of the package. Core does not know its name. */
interface RecordReads {
    aggregate(collection: string, query: object): Promise<{ readonly group: readonly unknown[] }[]>
}

/**
 * Deletes the assignments of those records that are not there. One transaction, so a record that comes again keeps them.
 * False when rows are left.
 */
async function deleteLost(tx: Tx, collection: string, ids: string[]): Promise<boolean> {
    const present = await (tx as RecordReads).aggregate(collection, {
        where: { id: { _in: ids } },
        groupBy: ['id'],
        measures: [{ fn: 'count', as: 'rows' }],
    })
    const here = new Set(present.map(({ group }) => group[0]))
    const lost = ids.filter(id => !here.has(id))
    if (lost.length === 0) return true
    const assignments = await tx.find('core/label_assignments', {
        where: { collection: { _eq: collection }, record_id: { _in: lost } },
        fields: ['id'],
        limit: DELETES,
    })
    // A derived delete: a row says only that a record, which is gone, had a label
    await tx.batch(assignments.map(({ id }) => ({ delete: 'core/label_assignments', id })))
    return assignments.length < DELETES
}

/** The records that are left when the time of the run ends. */
async function removeLost(
    db: Db,
    collection: string,
    ids: string[],
    end: number
): Promise<string[]> {
    for (let start = 0; start < ids.length; start += MOST_IN_LIST) {
        const part = ids.slice(start, start + MOST_IN_LIST)
        let isDone = false
        while (!isDone) {
            if (Date.now() >= end) return ids.slice(start)
            isDone = await db.transaction(tx => deleteLost(tx, collection, part))
        }
    }
    return []
}

/** The place where the run stopped, or null at the end. */
async function checkAll(db: Db, collection: string, from: string, end: number) {
    let after = from
    while (Date.now() < end) {
        const page = await db.find('core/label_assignments', {
            where: { collection: { _eq: collection }, record_id: { _gt: after } },
            orderBy: [{ field: 'record_id', direction: 'asc' }],
            fields: ['record_id'],
            limit: PAGE,
        })
        const ids = [...new Set(page.map(({ record_id }) => record_id))]
        // A record with rows that are left is looked at again
        if ((await removeLost(db, collection, ids, end)).length > 0) return after
        if (page.length < PAGE) return null
        after = ids[ids.length - 1]
    }
    return after
}

/**
 * Call it one time for each collection whose records can have labels, in the server entry of the package, after each
 * hook whose work deletes records of that collection:
 *
 *     bindLabels({ cron, hooks, jobs }, 'widgets/parts')
 *
 * - The delete of a record, also with its parent, starts a job that deletes its label assignments, those of each user.
 *   An update does nothing, so a record in a trash keeps its labels.
 * - A daily check does it for an assignment that no delete saw: one that arrived after the delete of its record, one of
 *   a record that went with a deleted user, and one of a record that never was there.
 *
 * `core/label_assignments` names its record with two texts, so the database has no cascade for it.
 */
export function bindLabels({ cron, hooks, jobs }: LabelServer, collection: Address): void {
    const job = `${collection.replace('/', '.')}.lost-labels`

    jobs.define<LostLabels>(job, async ({ payload, db }) => {
        const end = Date.now() + RUN_BUDGET_MS
        const { ids, after = '' } = payload
        if (ids !== undefined) {
            const left = await removeLost(db, collection, ids, end)
            if (left.length === 0) return
            // No key: one that waits for other records, with the same first id, would take the place of this one
            await jobs.enqueue(job, { collection, ids: left })
            return
        }
        const stopped = await checkAll(db, collection, after, end)
        if (stopped === null) return
        await jobs.enqueue(job, { collection, after: stopped }, { key: `${job}:after:${stopped}` })
    })

    hooks.beforeCommit(collection, async ({ changes }) => {
        const ids = changes.filter(change => change.operation === 'delete').map(change => change.id)
        for (let start = 0; start < ids.length; start += IDS_PER_JOB) {
            const payload = { collection, ids: ids.slice(start, start + IDS_PER_JOB) }
            await jobs.enqueue(job, payload)
        }
    })

    cron.schedule(job, '41 4 * * *', job, { payload: { collection } })
}
