// The job of core that makes a classification, one step in each job. A step makes one request to the provider at most.
//
// The evidence is in no payload and no row: each step asks the package again, so it has the access of now. The users of a
// job share one request when it would have the same bytes for all of them. When it would not, the step makes no request,
// and each group goes on in a job of its own.

import { type Db, type JobContext, jobs, kv, log, type Tx } from 'ferrobase:server'
import {
    callPackage,
    PACKAGE_LIMIT_MS,
} from '@tinycld/core/server/internal/classifier/call-package'
import { connect } from '@tinycld/core/server/internal/classifier/connection'
import { askInBudget } from '@tinycld/core/server/internal/classifier/engine'
import { type ClassifiedRecord, findSource } from '@tinycld/core/server/internal/classifier/entries'
import {
    checkEvidence,
    type Group,
    groupsOf,
    type Member,
} from '@tinycld/core/server/internal/classifier/groups'
import { takeTurn } from '@tinycld/core/server/internal/classifier/limits'
import { activeUsers, readLabels } from '@tinycld/core/server/internal/classifier/members'
import type { TaxonomyLabel } from '@tinycld/core/server/internal/classifier/payload'
import { RESULT_JOB, type ResultPayload } from '@tinycld/core/server/internal/classifier/result'
import { saveClassifications, type UserResult } from '@tinycld/core/server/internal/classifier/save'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'
import {
    afterAnswer,
    type ClassifyError,
    type ClassifyResult,
    type ClassifyStep,
    endWithout,
    type StepState,
} from '@tinycld/core/server/internal/classifier/steps'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

export const STEP_JOB = 'classifier-step'
/** The last run makes no request: it only ends the classification. */
export const STEP_ATTEMPTS = 5

/** The server stops a job at 10 s, and the step must still write its end. */
const JOB_TIME_MS = 9_000
const LONGEST_REQUEST_MS = 8_000
const SHORTEST_REQUEST_MS = 1_000

export interface StepPayload extends ClassifiedRecord, StepState {
    app: string
    /** The ids of rows of `core/classifier_requests`, `MOST_USERS` at most. */
    requests: string[]
}

/** What comes next for some users. The cost of the step is for all of them together. */
interface Ending {
    members: readonly Member[]
    step: ClassifyStep
}

interface Plan {
    failed: { members: readonly Member[]; error: ClassifyError }[]
    groups: Group[]
}

const optionsForm = z.object({
    labels: z.enum(['personal', 'org']).optional(),
    needsFull: z.boolean().optional(),
})

/** The users who have a request that waits for this step. */
async function readMembers(db: Db, { app, requests, step }: StepPayload) {
    const rows = await db.find('core/classifier_requests', {
        where: { id: { _in: requests }, step: { _eq: step } },
    })
    if (rows.length === 0) return null
    const users = await activeUsers(
        db,
        rows.map(({ user }) => user)
    )
    const labelsOf = await readLabels(
        db,
        app,
        users.map(({ id }) => id)
    )
    const requestOf = new Map(rows.map(({ id, user }) => [user, id]))
    const members = users.map(
        (user): Member => ({
            request: requestOf.get(user.id) ?? '',
            user,
            labels: labelsOf(user.id, undefined),
            needsFull: false,
        })
    )
    return { members, labelsOf }
}

type Found = NonNullable<Awaited<ReturnType<typeof readMembers>>>

/** Asks the package who gets which request. A user who is in no part of the plan gets nothing. */
async function planOf(
    { app, collection, recordId, stage }: StepPayload,
    { members, labelsOf }: Found,
    attempt: number
): Promise<Plan> {
    const failAll = (error: ClassifyError): Plan => ({ failed: [{ members, error }], groups: [] })
    const source = findSource(app)
    if (source === undefined) {
        log.warn('classifier.step', 'the package of a classification is gone', { app })
        return failAll('package_gone')
    }
    if (attempt >= STEP_ATTEMPTS) return failAll('interrupted')

    const end = Date.now() + PACKAGE_LIMIT_MS
    const chosen = await callPackage(app, 'options', PACKAGE_LIMIT_MS, async () => {
        const withOptions: Member[] = []
        for (const member of members) {
            const options = optionsForm.parse((await source.options?.(member.user)) ?? {})
            const labels = labelsOf(member.user.id, options.labels)
            withOptions.push({ ...member, labels, needsFull: options.needsFull ?? false })
        }
        return withOptions
    })
    if (chosen === null) return failAll('package_failed')
    // With one label there is no choice
    const ready = chosen.value.filter(({ labels }) => labels.length >= 2)
    if (ready.length === 0) return { failed: [], groups: [] }

    const users = ready.map(({ user }) => user)
    const given = await callPackage(app, 'evidence', Math.max(end - Date.now(), 0), async () =>
        checkEvidence(await source.evidence({ collection, recordId, users }, { stage }), ready)
    )
    if (given === null) {
        return { failed: [{ members: ready, error: 'package_failed' }], groups: [] }
    }
    const { groups, tooLarge, withoutBody } = groupsOf(ready, given.value, stage)
    const failed: Plan['failed'] = [
        { members: tooLarge, error: 'payload_too_large' },
        // The first answer stays. This error is for a user whose labels do not have it any more
        { members: withoutBody, error: 'invalid_choice' },
    ]
    return { groups, failed: failed.filter(({ members }) => members.length > 0) }
}

interface Outcome {
    endings: Ending[]
    /** Writes what the request cost, in the transaction of the endings. */
    settle?: (tx: Tx) => Promise<void>
}

/** Makes the request of a group. `state` has the part of the cost that this group has. */
async function askFor(
    { members, evidence, payload, needsFull }: Group,
    state: StepState,
    end: number,
    db: Db
): Promise<Outcome> {
    const stopFor = (some: readonly Member[], error: ClassifyError): Ending => ({
        members: some,
        step: endWithout(state, error),
    })
    const connection = await connect()
    if (connection === null) return { endings: [stopFor(members, 'unavailable')] }

    let served: readonly Member[] = members
    const endings: Ending[] = []
    if (state.stage === 'metadata' && !state.isRepeat) {
        const now = Date.now()
        const refused = await db.transaction(
            async () => {
                const over: string[] = []
                for (const { user } of members) {
                    if (!(await takeTurn(kv, user.id, now))) over.push(user.id)
                }
                return over
            },
            // The same key in each run: a job that runs again counts nobody two times
            { key: 'classifier-turns-of-persons' }
        )
        const over = new Set(refused)
        served = members.filter(({ user }) => !over.has(user.id))
        const others = members.filter(({ user }) => over.has(user.id))
        if (others.length > 0) endings.push(stopFor(others, 'too_many'))
        if (served.length === 0) return { endings }
    }

    const settings = await readClassifierSettings(db)
    const limitMs = Math.min(Math.max(end - Date.now(), SHORTEST_REQUEST_MS), LONGEST_REQUEST_MS)
    const asked = await askInBudget(connection, payload, {
        labels: evidence.labels,
        budgetUsd: settings.budgetUsd,
        limitMs,
        db,
        // A new key in each run: a job that runs again makes a new request, which must be counted too
        options: { key: `classifier-${crypto.randomUUID()}` },
    })
    if (asked === null) endings.push(stopFor(served, 'budget_exceeded'))
    else {
        const rules = { ...settings, needsFull }
        const step = afterAnswer(state, asked.answer, asked.costUsd, rules)
        endings.push({ members: served, step })
    }
    return { endings, settle: asked?.settle }
}

async function outcomeOf(
    { step, stage, isRepeat, first, costUsd }: StepPayload,
    { failed, groups }: Plan,
    end: number,
    db: Db
): Promise<Outcome> {
    // The users who are left have the cost of the steps before
    const count = [...failed, ...groups].reduce((total, { members }) => total + members.length, 0)
    /** For users who have the same labels. */
    const stateOf = (size: number, labels: readonly TaxonomyLabel[]): StepState => ({
        step,
        stage,
        isRepeat,
        // The answer of the first stage, when its label is still there
        first: first !== null && labels.some(({ name }) => name === first.label) ? first : null,
        costUsd: (costUsd / count) * size,
    })

    const endings = failed.flatMap(({ members, error }) =>
        members.map(
            (member): Ending => ({
                members: [member],
                step: endWithout(stateOf(1, member.labels), error),
            })
        )
    )
    const withState = groups.map(group => ({
        group,
        state: stateOf(group.members.length, group.evidence.labels),
    }))
    const [only, ...more] = withState
    if (only === undefined) return { endings }
    if (more.length === 0) {
        const asked = await askFor(only.group, only.state, end, db)
        return { ...asked, endings: [...endings, ...asked.endings] }
    }
    for (const { group, state } of withState) {
        const next = { ...state, step: step + 1 }
        endings.push({ members: group.members, step: { next, delayMs: 0 } })
    }
    return { endings }
}

/** The result with the row and the label of this user: the group has those of one of its users. */
function resultFor({ labels }: Member, result: ClassifyResult, costUsd: number): ClassifyResult {
    if (result.error !== null) return { ...result, costUsd }
    const option = labels.find(({ name }) => name === result.label) ?? result.option
    return { ...result, option, costUsd }
}

/** Writes the end of the step: the results or the next jobs, and the cost. */
async function commit(tx: Tx, payload: StepPayload, { endings, settle }: Outcome) {
    await settle?.(tx)
    const { app, collection, recordId, requests, step } = payload
    // A row can be gone or have another step: a newer request took its place
    const rows = await tx.find('core/classifier_requests', {
        where: { id: { _in: requests }, step: { _eq: step } },
    })
    const open = new Map(rows.map(row => [row.id, row]))
    const results: UserResult[] = []
    for (const { members, step: after } of endings) {
        const waiting = members.filter(({ request }) => open.has(request))
        if (waiting.length === 0) continue
        if ('done' in after) {
            const costUsd = after.done.costUsd / members.length
            for (const member of waiting) {
                results.push({
                    user: member.user.id,
                    result: resultFor(member, after.done, costUsd),
                    preview: open.get(member.request)?.preview ?? false,
                })
            }
            continue
        }
        const ids = waiting.map(({ request }) => request)
        await tx.batch(
            ids.map(id => ({
                update: 'core/classifier_requests',
                id,
                set: { step: after.next.step },
            }))
        )
        for (const id of ids) open.delete(id)
        const next = { app, collection, recordId, requests: ids, ...after.next }
        await jobs.enqueue(STEP_JOB, next satisfies StepPayload, { delay: after.delayMs })
    }
    if (open.size > 0) {
        const gone = [...open.keys()]
        await tx.batch(gone.map(id => ({ delete: 'core/classifier_requests', id })))
    }
    if (results.length === 0) return
    const created = await saveClassifications(tx, { app, collection, recordId }, results)
    // One job for each user: a failure for one does not stop the others
    for (const result of results) {
        const told: ResultPayload = { app, collection, recordId, created, ...result }
        await jobs.enqueue(RESULT_JOB, told)
    }
}

export async function runStep({ payload, job, db }: JobContext<StepPayload>): Promise<void> {
    const end = Date.now() + JOB_TIME_MS
    const found = await readMembers(db, payload)
    // A run before this one came to its end
    if (found === null) return
    const plan = await planOf(payload, found, job.attempt)
    const outcome = await outcomeOf(payload, plan, end, db)
    await db.transaction(tx => commit(tx, payload, outcome), { key: 'classifier-end-of-step' })
}
