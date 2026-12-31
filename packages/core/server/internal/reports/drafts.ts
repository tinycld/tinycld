// The report drafts of a removed person that nobody else has: not published, not shipped, and with no share. After the
// delete of the person nobody can open one, so the removal deletes them (owner decision, 2026-12-24).
//
// The transaction of the delete takes the first ones, and a job the rest. Also with no job nobody can read a draft that is
// left.
//
// A draft with a share stays. When its last share goes later, nobody can open it either, so it goes then (owner decision,
// 2026-12-25). It is the same when somebody published it, its last share went, and it is then unpublished.

import { type AggregateDb, type Db, hooks, jobs, log, type Tx } from 'ferrobase:server'
import { auditEvent, viaOf } from '@tinycld/core/server/audit'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { idsOf } from '@tinycld/core/server/internal/ids'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'

const DRAFTS_JOB = 'reports-removed-drafts'
/** The most values that `_in` takes. */
const PART = 100
/**
 * The most that the transaction of the delete does itself: enough for almost each person. `time` is in ms. With less than
 * `least`, all of it is for the job.
 */
const IN_DELETE = { drafts: PART, time: 500, least: 100 }

export interface DraftsPayload {
    /** The removed person. */
    user: string
    /** Who did the removal, for the audit log. Null for the CLI and a seed. */
    actor?: string | null
}

const draftsOf = (user: string) =>
    ({
        owner: { _eq: user },
        published: { _eq: false },
        _or: [{ shipped_key: { _is_null: true } }, { shipped_key: { _eq: '' } }],
    }) as const

/**
 * The ids of the drafts of `user` that have no share, with no row in memory. `check` runs after each part, for a caller
 * with a limit of time.
 */
export async function unsharedDrafts(db: AggregateDb, user: string, check?: () => void) {
    const ids = await idsOf(db, 'core/reports', draftsOf(user))
    check?.()
    const unshared: string[] = []
    for (let start = 0; start < ids.length; start += PART) {
        const part = ids.slice(start, start + PART)
        const shared = await db.aggregate('core/report_shares', {
            where: { report: { _in: part } },
            groupBy: ['report'],
            measures: [{ fn: 'count', as: 'shares' }],
        })
        check?.()
        const kept = new Set(shared.map(({ group }) => String(group[0])))
        unshared.push(...part.filter(id => !kept.has(id)))
    }
    return unshared
}

/** Who did the change that ends a draft, and how, for the audit log. A job has no session of its own. */
export interface Doer {
    actor: string | null
    via: ReturnType<typeof viaOf>
}

/** The entry has no text of the draft: each manager reads the log, and only the owner read the draft. */
async function deleteDraft(db: Tx, id: string, { actor, via }: Doer) {
    await db.batch([{ delete: 'core/reports', id }])
    await auditEvent(db, {
        key: null,
        verb: 'deleted',
        resourceType: 'core/reports',
        resourceId: id,
        actor,
        via,
    })
}

/** Deletes the draft `id` of the removed `user`, unless somebody has a share of it or published it in the meantime. */
async function deleteUnshared(tx: Tx, id: string, user: string, by: Doer) {
    const [left] = await tx.aggregate('core/reports', {
        where: { id: { _eq: id }, ...draftsOf(user) },
        measures: [{ fn: 'count', as: 'count' }],
    })
    const [shares] = await tx.aggregate('core/report_shares', {
        where: { report: { _eq: id } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(left?.values.count) === 0 || Number(shares?.values.count) > 0) return
    await deleteDraft(tx, id, by)
}

// Ferrobase refuses the removal of a person in a session of a token or of an impersonation, so there is no `via`
const removerOf = (actor: string | null): Doer => ({ actor, via: null })

interface Removal extends DraftsPayload {
    /** The ids of `unsharedDrafts`. */
    drafts: string[]
    deadline: Pick<OffboardDeadline, 'left'>
}

/**
 * For the transaction of the delete of the user. It deletes the first drafts and makes the job for the rest. It uses at
 * most half of the time that all parts of core still have: this work can wait, so it must not be the reason of a refusal.
 */
export async function startDraftRemoval(db: Tx, { user, actor, drafts, deadline }: Removal) {
    const time = Math.min(IN_DELETE.time, deadline.left() / 2)
    const end = Date.now() + time
    let deleted = 0
    if (time >= IN_DELETE.least && drafts.length > 0) {
        for (const id of drafts.slice(0, IN_DELETE.drafts)) {
            if (Date.now() >= end) break
            await deleteDraft(db, id, removerOf(actor ?? null))
            deleted += 1
        }
    }
    if (deleted < drafts.length) {
        await jobs.enqueue(DRAFTS_JOB, { user, actor }, { key: user })
    }
}

/**
 * The job of `startDraftRemoval`. It is safe to run again: it looks for what is left, and checks each draft again in the
 * transaction that deletes it. With more to do than fits in `time`, it starts the next one. A draft that does not go does
 * not keep the others: the job goes on, and fails at its end.
 */
export async function removeDrafts(
    { user, actor = null }: DraftsPayload,
    db: Db,
    server: { jobs: Pick<typeof jobs, 'enqueue'>; log: Pick<typeof log, 'error' | 'warn'> },
    time = JOB_TIME
) {
    const end = Date.now() + time
    const [owner] = await db.aggregate('users', {
        where: { id: { _eq: user } },
        groupBy: ['deleted'],
        measures: [{ fn: 'count', as: 'count' }],
    })
    // Ferrobase never makes a deleted user active again. If that changes, this must not take the drafts of a live person
    if (owner !== undefined && !owner.group[0]) {
        server.log.error('reports.drafts', 'the user is not deleted, so the drafts stay', { user })
        return
    }
    let failure: { error: unknown } | undefined
    let deleted = 0
    for (const [index, id] of (await unsharedDrafts(db, user)).entries()) {
        // Not before the first one, so each job does a part
        if (index > 0 && Date.now() >= end) {
            // With nothing deleted, the next job would be this one again, for ever
            if (failure !== undefined && deleted === 0) throw failure.error
            // In a transaction with a key, so a second run of this job makes no second job
            await db.transaction(
                async () => void (await server.jobs.enqueue(DRAFTS_JOB, { user, actor })),
                { key: 'reports-drafts-next-job' }
            )
            return
        }
        try {
            // Each draft with its own key: a second run finds other drafts. A share can come after the read of the ids
            await db.transaction(tx => deleteUnshared(tx, id, user, removerOf(actor)), {
                key: `draft-${id}`,
            })
            deleted += 1
        } catch (error) {
            failure ??= { error }
            server.log.warn('reports.drafts', 'a draft of a removed user is still there', {
                reportId: id,
                ...kindOfError(error),
            })
        }
    }
    if (failure !== undefined) throw failure.error
}

jobs.define<DraftsPayload>(DRAFTS_JOB, ({ payload, db }) =>
    removeDrafts(payload, db, { jobs, log })
)

const SHARES_JOB = 'reports-last-shares'
/** The most reports of one job. The server stops a job at 10 s. */
const JOB_REPORTS = 500

export interface LastSharesPayload extends Doer {
    /** The reports that lost a share, or that are not published any more. */
    reports: string[]
}

/**
 * Looks after the commit which of `reports` are kept drafts with no share, and deletes these. Call it in the transaction
 * that removes the shares or unpublishes. A job for all of them, and not an `after` hook: that stores a run for each share,
 * and the runs for a large group stop the other writes.
 */
export async function afterSharesRemoved(reports: readonly string[], by: Doer) {
    const all = [...new Set(reports)]
    for (let start = 0; start < all.length; start += JOB_REPORTS) {
        await jobs.enqueue(SHARES_JOB, { reports: all.slice(start, start + JOB_REPORTS), ...by })
    }
}

/** The person and the session of a hook. No user is the server itself. */
const doerOf = (
    user: { readonly id: string; readonly session: { readonly kind: string } } | null
): Doer => ({ actor: user?.id ?? null, via: viaOf(user?.session ?? null) })

// The delete of a user runs no such hook, so `offboardReports` calls `afterSharesRemoved` itself
hooks.beforeCommit('core/report_shares', async ({ changes, user }) => {
    // A share that the write deletes and makes again with its id is one change, and can be of another report
    const lost = changes.flatMap(({ record, old }) =>
        record?.report === old?.report ? [] : (old?.report ?? [])
    )
    await afterSharesRemoved(lost, doerOf(user))
})

hooks.beforeCommit('core/reports', async ({ changes, user }) => {
    const unpublished = changes.flatMap(({ id, record, old }) =>
        old?.published && record && !record.published ? [id] : []
    )
    await afterSharesRemoved(unpublished, doerOf(user))
})

/** The drafts among `ids` whose owner is removed. */
async function draftsOfRemoved(db: Db, ids: string[]) {
    const drafts = await db.find('core/reports', {
        where: { id: { _in: ids }, published: { _eq: false } },
        fields: ['owner'],
        // `ids` is one part
        limit: PART,
    })
    const owners = [...new Set(drafts.flatMap(({ owner }) => owner ?? []))]
    if (owners.length === 0) return []
    const removed = await db.find('users', {
        where: { id: { _in: owners }, deleted: { _eq: true } },
        fields: ['id'],
        limit: PART,
    })
    const gone = new Set(removed.map(({ id }) => id))
    return drafts.flatMap(({ id, owner }) => (owner && gone.has(owner) ? [{ id, owner }] : []))
}

// It can come late and run again, so it reads all again. Full authority: it skips the rule that only the owner deletes a
// draft. This is safe, because that owner is gone and nobody has a share.
jobs.define<LastSharesPayload>(SHARES_JOB, async ({ payload: { reports, ...by }, db }) => {
    let failure: { error: unknown } | undefined
    for (let start = 0; start < reports.length; start += PART) {
        for (const { id, owner } of await draftsOfRemoved(db, reports.slice(start, start + PART))) {
            try {
                await db.transaction(tx => deleteUnshared(tx, id, owner, by), {
                    key: `draft-${id}`,
                })
            } catch (error) {
                // The others go first
                failure ??= { error }
            }
        }
    }
    if (failure !== undefined) throw failure.error
})
