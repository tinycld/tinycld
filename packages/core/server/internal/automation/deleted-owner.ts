// Cleans up the personal rules of a deleted user: deletes their secrets and turns the rules off. The rules stay.
//
// It is only a clean-up. From the commit of the delete on, `ruleActor` refuses each run and each action of these rules,
// and `secretOfAction` gives no secret of them. So a job can do the work later, and the transaction of the delete does only
// a small part. The tests delete a person with 20,001 rules that are off, and one with nine rules of 950,000 characters.

import type { AggregateDb, Db, Tx } from 'ferrobase:server'
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { JOB_TIME } from '@tinycld/core/server/internal/automation/runs'
import { idPartsOf, idsOf } from '@tinycld/core/server/internal/ids'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import type { OffboardDeadline } from '@tinycld/core/server/internal/offboard/deadline'
import { LARGEST_SIZE } from '@tinycld/core/shared/internal/lib/automation/rule-size'

export const DELETED_OWNER_JOB = 'automation-deleted-owner'
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
/** The most values that `_in` takes, and the most secrets that one batch deletes. */
const PART = 100
/**
 * What the transaction of the delete does itself: enough for almost each person, and then no secret stays after the
 * delete. The rest is for the job. `time` is the most, in ms. With less than `least`, all of it is for the job: the first
 * part of the work, which has no limit of its own, would then take the time of the other parts of core.
 */
const IN_DELETE = { secrets: 1_000, time: 500, least: 100 }
// The name must not push the end of the text over the limit of the delivery
const NAME = { characters: 200, bytes: 800 }
/** The longest that `kv` keeps a value. The check comes after one hour. */
const DONE_TTL = 30 * DAY

/** The rules that are on come first, then those that are off. In each of the two, the rules up to `after` are done. */
interface Place {
    enabled: boolean
    after?: string
}

const FIRST: Place = { enabled: true }

export interface DeletedOwnerPayload {
    user: string
    /** The place up to which no rule has a secret any more. */
    done?: Place
    /** A secret before this place could not go. */
    hadFault?: boolean
    /** Only in a check, which looks if the work ended: 1 for the first one. */
    check?: number
}

const doneKey = (user: string) => `automation.deleted-owner-done:${user}`

/** With `enabled`: it comes before the id in the index, and without it each part would read all the rules of the person. */
const personalRulesOf = (user: string, enabled: boolean) =>
    ({ owner: { _eq: user }, scope: { _eq: 'personal' }, enabled: { _eq: enabled } }) as const

interface Secrets {
    user: string
    done?: Place
    isLate(): boolean
    remove(secretIds: string[]): Promise<void>
}

/**
 * Deletes the secrets, by rule. It gives the place up to which no rule has one any more. It looks at the time only after
 * a part of the work: else, when the first reads take all the time, each job would give its own place to the next one.
 */
async function deleteSecrets(
    db: AggregateDb,
    { user, done: before = FIRST, isLate, remove }: Secrets
): Promise<{ isDone: boolean; done: Place }> {
    let done = before
    for (const enabled of before.enabled ? [true, false] : [false]) {
        if (enabled !== done.enabled) done = { enabled }
        const where = {
            ...personalRulesOf(user, enabled),
            ...(done.after && { id: { _gt: done.after } }),
        }
        for await (const rules of idPartsOf(db, 'core/rules', where)) {
            for (let start = 0; start < rules.length; start += PART) {
                const some = rules.slice(start, start + PART)
                const secrets = await idsOf(db, 'core/rule_secrets', { rule: { _in: some } })
                for (let first = 0; first < secrets.length; first += PART) {
                    await remove(secrets.slice(first, first + PART))
                    if (first + PART < secrets.length && isLate()) return { isDone: false, done }
                }
                done = { enabled, after: some.at(-1) }
                if (isLate()) return { isDone: false, done }
            }
        }
    }
    return { isDone: true, done }
}

const deleteAll = (ids: string[]) => ids.map(id => ({ delete: 'core/rule_secrets' as const, id }))

/**
 * For the transaction of the delete of the user. It deletes the first secrets, and makes the job for the rest. A stop of
 * the server does not lose the job, and a refusal or a dry run drops it.
 *
 * The second job is the check. It is there before the work starts, so also a stop of the server in the last attempt of
 * the first job leaves a trace.
 *
 * It uses at most half of the time that all parts of core still have: this work can wait, so it must not be the reason of
 * a refusal.
 */
export async function startCleanUp(
    db: Tx,
    user: string,
    { jobs, deadline }: Pick<EngineServer, 'jobs'> & { deadline: Pick<OffboardDeadline, 'left'> }
) {
    const time = Math.min(IN_DELETE.time, deadline.left() / 2)
    const end = Date.now() + time
    let count = 0
    if (time >= IN_DELETE.least) {
        await deleteSecrets(db, {
            user,
            isLate: () => count >= IN_DELETE.secrets || Date.now() >= end,
            async remove(ids) {
                await db.batch(deleteAll(ids))
                count += ids.length
            },
        })
    }
    const work: DeletedOwnerPayload = { user }
    const check: DeletedOwnerPayload = { user, check: 1 }
    await jobs.enqueue(DELETED_OWNER_JOB, work, { key: user })
    await jobs.enqueue(DELETED_OWNER_JOB, check, { key: `${user}:check-1`, delay: HOUR })
}

/** Makes the next check, then tells the administrators that the work did not end. A notice that fails keeps the check. */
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
    const job = { key: `${user}:check-${check + 1}`, delay: DAY }
    await db.transaction(async () => void (await jobs.enqueue(DELETED_OWNER_JOB, next, job)), {
        key: `deleted-owner-check-${check}`,
    })
    const options = { key: `automation.deleted-owner:${user}:${check}` }
    await db.transaction(() => notify.notifyAdministrators(request, options), {
        key: `deleted-owner-notice-${check}`,
    })
}

/** Without a read of the rule, which can be too large for the memory of the job. */
async function sizeOfStored(db: AggregateDb, id: string) {
    const [found] = await db.aggregate('core/rules', {
        where: { id: { _eq: id } },
        measures: [{ fn: 'max', field: 'size', as: 'size' }],
    })
    return found?.values.size ?? null
}

/**
 * The job of `startCleanUp`. It is safe to run again: it looks for what is left. With more to do than fits in its time,
 * it starts the next one. The secrets go first, because they are what must not stay.
 *
 * A part with a fault does not keep the others: the job goes on, and fails at its end. The work then never counts as
 * done, so the next check tries it again and tells the administrators.
 */
export async function cleanUp(
    { user, done, hadFault, check }: DeletedOwnerPayload,
    db: Db,
    server: Pick<EngineServer, 'jobs' | 'kv' | 'log' | 'notify'>
) {
    const end = Date.now() + JOB_TIME
    const isLate = () => Date.now() >= end
    const { jobs, kv, log } = server
    if (check !== undefined && (await kv.get(doneKey(user))) !== null) return
    // Ferrobase never makes a deleted user active again. If that changes, this must not take the rules of a live person
    // Not the full row: a user writes own texts there, and a row that is too large for the memory would end each try
    const [owner] = await db.aggregate('users', {
        where: { id: { _eq: user } },
        groupBy: ['name', 'deleted'],
        measures: [{ fn: 'count', as: 'count' }],
    })
    const [name, isDeleted] = owner?.group ?? ['', true]
    if (!isDeleted) {
        log.error('automation.deleted_owner', 'the user is not deleted, so the rules stay', {
            user,
        })
        return
    }
    let failure: { error: unknown } | undefined
    let failedNotice: typeof failure
    if (check !== undefined) {
        try {
            await tellNotDone({ user, check }, String(name ?? ''), db, server)
        } catch (error) {
            // Only a failure of the job when the work does not end: else there is nothing to tell any more
            failedNotice = { error }
            log.error('automation.deleted_owner', 'the administrators were not told', {
                user,
                check,
                ...kindOfError(error),
            })
        }
    }

    const goOn = (next: DeletedOwnerPayload) =>
        db.transaction(async () => void (await jobs.enqueue(DELETED_OWNER_JOB, next)), {
            key: 'deleted-owner-next-job',
        })

    let removed = 0
    const secrets = await deleteSecrets(db, {
        user,
        done,
        isLate,
        async remove(ids) {
            // With its own key: a job that runs again finds other secrets
            const removeSome = async (key: string, some: string[]) => {
                await db.transaction(async tx => void (await tx.batch(deleteAll(some))), { key })
                removed += some.length
            }
            try {
                return await removeSome(`secrets-from-${ids[0]}`, ids)
            } catch {
                // One with a fault takes the batch back, so each one is tried alone
            }
            for (const id of ids) {
                try {
                    await removeSome(`secret-${id}`, [id])
                } catch (error) {
                    failure ??= { error }
                    log.warn(
                        'automation.deleted_owner',
                        'a secret of a deleted user is still there',
                        {
                            secretId: id,
                            ...kindOfError(error),
                        }
                    )
                }
            }
        },
    })
    const hasFault = failure !== undefined || hadFault === true
    if (!secrets.isDone) {
        if (failedNotice !== undefined) throw failedNotice.error
        // In the middle of a part the place does not move. With no secret deleted, the next job would then be this one again,
        // for ever
        const hasMoved = !isSame(secrets.done, done ?? FIRST)
        if (failure !== undefined && removed === 0 && !hasMoved) throw failure.error
        // The next job has less work, because its place moved or a secret is gone. So the jobs have an end
        return void (await goOn({ user, done: secrets.done, hadFault: hasFault }))
    }

    const ofUser = personalRulesOf(user, true)
    const rulesOn = await idsOf(db, 'core/rules', ofUser)
    // A rule with no size counts as too large, because nobody knows: see `size` in the schema. But raw SQL that changes the actions of a
    // rule and leaves its size is not found here, and no other filter finds it
    const where = {
        ...ofUser,
        _or: [{ size: { _gt: LARGEST_SIZE } }, { size: { _is_null: true } }],
    } as const
    // No save makes such a rule. A size that is too large comes only from raw SQL. An empty one comes from raw SQL too, and
    // from a rule that no write changed since the migration 0015. The write of such a rule can need more than the time of
    // a hook, in each try. So it stays on, and counts as done: it never runs, and its secrets are gone.
    //
    // No index has `size` here, so this reads each rule that is still on: 16 ms for 20,000 rules of 3,000 characters in
    // SQLite alone, and 83 ms with 60,000 characters. Ferrobase takes `id` only as the last field of an index. With `size`
    // before it, each part of `idPartsOf` reads all entries of the person, which costs more. SQLite does not use a second
    // index with `size`
    const tooLarge = new Set(await idsOf(db, 'core/rules', where))
    const toTurnOff = rulesOn.filter(id => !tooLarge.has(id))
    for (const [index, id] of toTurnOff.entries()) {
        // Not before the first one, so each job does a part
        if (index > 0 && isLate()) {
            failure ??= failedNotice
            // No new job after a fault of a rule: the rule is still on, so each new job would try it again, for ever. The
            // next attempt finds fewer rules, because those that are off are not read
            if (failure !== undefined) break
            return void (await goOn({ user, done: secrets.done, hadFault: hasFault }))
        }
        try {
            // One rule at a time: the commit holds each changed rule in memory (G118). The hooks of the write have 100 ms.
            // `largest-rule.test.ts` proves that the largest rule of `RULE_LIMITS` passes on the machine that runs it. The
            // margin on a slower machine waits for G120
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
    // An earlier job had it, and this one has nothing to try again. The next check starts from the first secret
    if (hasFault) return
    for (const id of tooLarge) {
        log.error('automation.deleted_owner', 'a rule is too large to turn off, so it stays', {
            ruleId: id,
            size: await sizeOfStored(db, id),
        })
    }
    await kv.set(doneKey(user), true, { ttl: DONE_TTL })
}
