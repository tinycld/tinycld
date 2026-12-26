// The report drafts of a removed person that nobody else has: not published, not shipped, and with no share. After the
// delete of the person nobody can open one, so the removal deletes them (owner decision, 2026-12-24).
//
// The transaction of the delete takes the first ones, and a job the rest. Also with no job nobody can read a draft that is
// left.
//
// A draft with a share stays. When its last share goes later, nobody can open it either, so it goes then (owner decision,
// 2026-12-25).

import { type AggregateDb, type Db, hooks, jobs, log, type Tx } from 'ferrobase:server'
import { auditEvent } from '@tinycld/core/server/audit'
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

/** The entry has no text of the draft: each manager reads the log, and only the owner read the draft. */
async function deleteDraft(db: Tx, id: string, actor: string | null) {
    await db.batch([{ delete: 'core/reports', id }])
    await auditEvent(db, {
        key: null,
        verb: 'deleted',
        resourceType: 'core/reports',
        resourceId: id,
        actor,
    })
}

/** Deletes the draft `id` of the removed `user`, unless somebody has a share of it or published it in the meantime. */
async function deleteUnshared(tx: Tx, id: string, { user, actor = null }: DraftsPayload) {
    const [left] = await tx.aggregate('core/reports', {
        where: { id: { _eq: id }, ...draftsOf(user) },
        measures: [{ fn: 'count', as: 'count' }],
    })
    const [shares] = await tx.aggregate('core/report_shares', {
        where: { report: { _eq: id } },
        measures: [{ fn: 'count', as: 'count' }],
    })
    if (Number(left?.values.count) === 0 || Number(shares?.values.count) > 0) return
    await deleteDraft(tx, id, actor)
}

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
            await deleteDraft(db, id, actor ?? null)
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
            await db.transaction(tx => deleteUnshared(tx, id, { user, actor }), {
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

// Not in the write that removes the share: the removal of a person or of a group takes many shares, and has little time.
// The run can come late and more than one time, so it reads all again. Full authority: it skips the rule that only the owner
// deletes a draft. This is safe, because that owner is gone and nobody has a share.
hooks.after('core/report_shares', 'delete', async ({ record, user, db }) => {
    if (!record.report) return
    const report = await db.get('core/reports', record.report, { fields: ['owner', 'published'] })
    if (!report?.owner || report.published) return
    const owner = await db.get('users', report.owner, { fields: ['deleted'] })
    if (!owner?.deleted) return
    const removed = { user: owner.id, actor: user?.id ?? null }
    await db.transaction(tx => deleteUnshared(tx, report.id, removed))
})
