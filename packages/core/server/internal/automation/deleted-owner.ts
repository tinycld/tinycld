// Cleans up the personal rules of a deleted user: deletes their secrets and turns the rules off. The rules stay.
//
// It is only a clean-up. From the commit of the delete on, `ruleActor` refuses each run and each action of these rules,
// and `secretOfAction` gives no secret of them. So a job can do the work later, and no number and no size of the personal
// rules can stop the delete.

import type { AggregateDb, Db, Tx } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { idPartsOf, idsOf } from '@tinycld/core/server/internal/offboard/ids'

export const DELETED_OWNER_JOB = 'automation-deleted-owner'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** The most values that `_in` takes, and the most secrets that one batch deletes. */
const PART = 100
/**
 * What the transaction of the delete does itself: enough for almost each person, and then no secret stays after the
 * delete. All offboard hooks have 5 s together, so the rest is for the job.
 */
const IN_DELETE = { secrets: 1_000, time: 500 }
// The name must not push the end of the text over the limit of the delivery
const NAME = { characters: 200, bytes: 800 }
/** The longest that `kv` keeps a value. The check comes after one hour. */
const DONE_TTL = 30 * DAY

export interface DeletedOwnerPayload {
    user: string
    /** The secrets of the rules up to this id are gone. */
    after?: string
    /** Only in a check, which looks if the work ended: 1 for the first one. */
    check?: number
}

const doneKey = (user: string) => `automation.deleted-owner-done:${user}`

const personalRulesOf = (user: string) =>
    ({ owner: { _eq: user }, scope: { _eq: 'personal' } }) as const

interface Secrets {
    user: string
    after?: string
    isLate(): boolean
    remove(secretIds: string[]): Promise<void>
}

/** Deletes the secrets, by rule. The rules up to the `after` that it gives have none any more. */
async function deleteSecrets(
    db: AggregateDb,
    { user, after, isLate, remove }: Secrets
): Promise<{ isDone: boolean; after?: string }> {
    let done = after
    const where = { ...personalRulesOf(user), ...(after && { id: { _gt: after } }) }
    for await (const rules of idPartsOf(db, 'core/rules', where)) {
        for (let start = 0; start < rules.length; start += PART) {
            const some = rules.slice(start, start + PART)
            const secrets = await idsOf(db, 'core/rule_secrets', { rule: { _in: some } })
            for (let first = 0; first < secrets.length; first += PART) {
                if (isLate()) return { isDone: false, after: done }
                await remove(secrets.slice(first, first + PART))
            }
            done = some.at(-1)
            if (isLate()) return { isDone: false, after: done }
        }
    }
    return { isDone: true, after: done }
}

const deleteAll = (ids: string[]) => ids.map(id => ({ delete: 'core/rule_secrets' as const, id }))

/**
 * For the transaction of the delete of the user. It deletes the first secrets, and makes the job for the rest. A stop of
 * the server does not lose the job, and a refusal or a dry run drops it.
 *
 * The second job is the check. It is there before the work starts, so also a stop of the server in the last attempt of
 * the first job leaves a trace.
 */
export async function startCleanUp(db: Tx, user: string, { jobs }: Pick<EngineServer, 'jobs'>) {
    const end = Date.now() + IN_DELETE.time
    let count = 0
    await deleteSecrets(db, {
        user,
        isLate: () => count >= IN_DELETE.secrets || Date.now() >= end,
        async remove(ids) {
            await db.batch(deleteAll(ids))
            count += ids.length
        },
    })
    const work: DeletedOwnerPayload = { user }
    const check: DeletedOwnerPayload = { user, check: 1 }
    await jobs.enqueue(DELETED_OWNER_JOB, work, { key: user })
    await jobs.enqueue(DELETED_OWNER_JOB, check, { key: `${user}:check-1`, delay: HOUR })
}

/** Tells the administrators that the work did not end, and makes the next check. The two are one transaction. */
async function tellNotDone(
    { user, check }: { user: string; check: number },
    name: string,
    db: Db,
    { jobs, log, notify }: Pick<EngineServer, 'jobs' | 'log' | 'notify'>
) {
    log.error('automation.deleted_owner', 'the rules of a deleted user are not cleaned up', {
        user,
        check,
    })
    const request = {
        type: 'automation_disabled',
        title: 'The rules of a deleted person are still there',
        body: `The server could not yet turn off the personal rules of “${fitText(name, NAME)}” and delete their secrets. These rules do not run. The server tries again now, and then each day. If this message comes again tomorrow, tell the person who manages the server.`,
    }
    const next: DeletedOwnerPayload = { user, check: check + 1 }
    await db.transaction(
        async () => {
            await notify.notifyAdministrators(request, {
                key: `automation.deleted-owner:${user}:${check}`,
            })
            await jobs.enqueue(DELETED_OWNER_JOB, next, {
                key: `${user}:check-${check + 1}`,
                delay: DAY,
            })
        },
        { key: `deleted-owner-check-${check}` }
    )
}

/**
 * The job of `startCleanUp`. It is safe to run again: it looks for what is left. With more to do than fits in its time,
 * it starts the next one. The secrets go first, because they are what must not stay.
 */
export async function cleanUp(
    { user, after, check }: DeletedOwnerPayload,
    db: Db,
    server: Pick<EngineServer, 'jobs' | 'kv' | 'log' | 'notify'>
) {
    const end = Date.now() + JOB_TIME
    const isLate = () => Date.now() >= end
    const { jobs, kv, log } = server
    if (check !== undefined && (await kv.get(doneKey(user))) !== null) return
    // Ferrobase never makes a deleted user active again. If that changes, this must not take the rules of a live person
    const owner = await db.get('users', user)
    if (owner !== null && !owner.deleted) {
        log.error('automation.deleted_owner', 'the user is not deleted, so the rules stay', {
            user,
        })
        return
    }
    if (check !== undefined) await tellNotDone({ user, check }, owner?.name ?? '', db, server)

    const goOn = (next: DeletedOwnerPayload) =>
        db.transaction(async () => void (await jobs.enqueue(DELETED_OWNER_JOB, next)), {
            key: 'deleted-owner-next-job',
        })

    const secrets = await deleteSecrets(db, {
        user,
        after,
        isLate,
        async remove(ids) {
            // With its own key: a job that runs again finds other secrets
            const key = `secrets-from-${ids[0]}`
            await db.transaction(async tx => void (await tx.batch(deleteAll(ids))), { key })
        },
    })
    if (!secrets.isDone) return void (await goOn({ user, after: secrets.after }))

    const rulesOn = { ...personalRulesOf(user), enabled: { _eq: true } }
    let failure: { error: unknown } | undefined
    for (const id of await idsOf(db, 'core/rules', rulesOn)) {
        if (isLate()) {
            // A new job has new attempts. After an error, that would go on for ever
            if (failure !== undefined) break
            return void (await goOn({ user, after: secrets.after }))
        }
        try {
            // One rule at a time: the commit holds each changed rule in memory (G118). The hooks of the write have 100 ms,
            // which is enough for each rule that a client can save: its first save passed the same hooks. Measured: a
            // client can save 6,000 small actions and not 9,000, and the job turns off 9,000 and not 13,000
            await db.transaction(
                async tx => void (await tx.update('core/rules', id, { enabled: false })),
                { key: `turn-off-${id}` }
            )
        } catch (error) {
            // One rule with a fault must not keep the others on
            failure ??= { error }
            log.warn('automation.deleted_owner', 'a rule of a deleted user is still on', {
                ruleId: id,
                ...kindOfError(error),
            })
        }
    }
    if (failure !== undefined) throw failure.error
    await kv.set(doneKey(user), true, { ttl: DONE_TTL })
}
