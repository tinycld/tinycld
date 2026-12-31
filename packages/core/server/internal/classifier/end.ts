// The job of core that writes what a step found: the results, and the jobs of the users who go on. It makes no request, so it
// can run again at no cost.

import { type JobContext, jobs, type Tx } from 'ferrobase:server'
import { activePersons } from '@tinycld/core/server/internal/automation/owner'
import { chunksOf, USERS_AT_ONCE } from '@tinycld/core/server/internal/classifier/chunks'
import type { ClassifiedRecord } from '@tinycld/core/server/internal/classifier/entries'
import { MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'
import { RESULT_JOB, type ResultPayload } from '@tinycld/core/server/internal/classifier/result'
import { saveClassifications, type UserResult } from '@tinycld/core/server/internal/classifier/save'
import {
    type EndPayload,
    STEP_JOB,
    type Work,
    worksOf,
} from '@tinycld/core/server/internal/classifier/works'

export const END_ATTEMPTS = 5

/**
 * Deletes the requests of `USERS_AT_ONCE` users at most, saves the results of those who can still have one, and starts the
 * job that gives each result to the package.
 */
export async function endRequests(
    tx: Tx,
    record: ClassifiedRecord & { app: string },
    results: readonly (UserResult & { request: string })[]
): Promise<void> {
    if (results.length === 0) return
    await tx.batch(
        results.map(({ request }) => ({ delete: 'core/classifier_requests', id: request }))
    )
    // The job can run a long time after the answer. A user who was removed or disabled since then, or is a
    // guest now, gets no new row
    const users = results.map(({ user }) => user)
    const active = new Set((await activePersons(tx, users)).map(({ id }) => id))
    const kept = results.filter(({ user }) => active.has(user))
    if (kept.length === 0) return
    const created = await saveClassifications(tx, record, kept)
    // One job for each user: a failure for one does not stop the others
    for (const { user, result, preview } of kept) {
        await jobs.enqueue(RESULT_JOB, {
            ...record,
            created,
            user,
            result,
            preview,
        } satisfies ResultPayload)
    }
}

/** The rows that still wait for this job. A row can be gone: a newer request took its place. */
async function openRows(tx: Tx, step: number, requests: readonly string[]) {
    const rows = await tx.find('core/classifier_requests', {
        where: { id: { _in: requests }, step: { _eq: step } },
        fields: ['preview'],
        // A payload has the requests of one call, which has at most this many users
        limit: MOST_USERS,
    })
    return new Map(rows.map(row => [row.id, row]))
}

async function doWorks(tx: Tx, payload: EndPayload, works: readonly Work[]) {
    const { app, collection, recordId, step } = payload
    const requests = works.flatMap(work =>
        'next' in work ? work.next.requests : work.member.request
    )
    const open = await openRows(tx, step, requests)
    const nexts = works.flatMap(work => {
        if (!('next' in work)) return []
        const waiting = work.next.requests.filter(id => open.has(id))
        if (waiting.length === 0) return []
        return [{ delay: work.delayMs, next: { ...work.next, requests: waiting } }]
    })
    if (nexts.length > 0) {
        await tx.batch(
            nexts.flatMap(({ next }) =>
                next.requests.map(id => ({
                    update: 'core/classifier_requests' as const,
                    id,
                    set: { step: next.step },
                }))
            )
        )
        for (const { next, delay } of nexts) await jobs.enqueue(STEP_JOB, next, { delay })
    }
    const results = works.flatMap(work => {
        if ('next' in work) return []
        const { member, result } = work
        const row = open.get(member.request)
        return row ? [{ ...member, result, preview: row.preview ?? false }] : []
    })
    await endRequests(tx, { app, collection, recordId }, results)
}

export async function runEnd({ payload, db }: JobContext<EndPayload>): Promise<void> {
    // The payload never changes, so a part has the same key and the same work in each run
    for (const [index, works] of chunksOf(worksOf(payload), USERS_AT_ONCE).entries()) {
        await db.transaction(tx => doWorks(tx, payload, works), {
            key: `classifier-end-part-${index}`,
        })
    }
    if (payload.gone.length === 0) return
    await db.transaction(
        async tx => {
            const open = await openRows(tx, payload.step, payload.gone)
            if (open.size === 0) return
            const ids = [...open.keys()]
            await tx.batch(ids.map(id => ({ delete: 'core/classifier_requests', id })))
        },
        { key: 'classifier-end-no-result' }
    )
}
