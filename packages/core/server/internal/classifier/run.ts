// The job of core that makes a classification, one step in each job. A step makes one request to the provider at most.
//
// The evidence is in no payload and no row: each step asks the package again, so it has the access of now. The users of a
// job share one request when it would have the same bytes for all of them. When it would not, the step makes no request,
// and each group goes on in a job of its own.
//
// The step gives what it found to the job in `end.ts`, in one small transaction. So the work for many users cannot take
// so long that the step runs again and pays for a second request.

import { type Db, type JobContext, jobs, kv, log, type Tx } from 'ferrobase:server'
import { isDemoUser } from '@tinycld/core/server/demo'
import { type Actor, activePersons } from '@tinycld/core/server/internal/automation/owner'
import {
    evidenceOf,
    optionsOf,
    PACKAGE_LIMIT_MS,
} from '@tinycld/core/server/internal/classifier/call-package'
import { chunksOf, USERS_AT_ONCE } from '@tinycld/core/server/internal/classifier/chunks'
import { connect } from '@tinycld/core/server/internal/classifier/connection'
import { askInBudget } from '@tinycld/core/server/internal/classifier/engine'
import { findSource } from '@tinycld/core/server/internal/classifier/entries'
import { type Group, groupsOf, type Member } from '@tinycld/core/server/internal/classifier/groups'
import { giveTurnBack, MOST_USERS, takeTurn } from '@tinycld/core/server/internal/classifier/limits'
import { readLabels } from '@tinycld/core/server/internal/classifier/members'
import { readClassifierSettings } from '@tinycld/core/server/internal/classifier/settings'
import {
    afterAnswer,
    afterPackageError,
    type ClassifyError,
    type ClassifyStep,
    endWithout,
    PACKAGE_TRIES,
    type StepState,
} from '@tinycld/core/server/internal/classifier/steps'
import {
    END_JOB,
    type Ending,
    type EndPayload,
    type OpenUser,
    type StepPayload,
} from '@tinycld/core/server/internal/classifier/works'

/** The last run makes no request: it only ends the classification. */
export const STEP_ATTEMPTS = 5

/** The server stops a job at 10 s. The rest is for the transaction after the request: it can take 1 s. */
const JOB_TIME_MS = 8_000
const LONGEST_REQUEST_MS = 7_500
const SHORTEST_REQUEST_MS = 1_000

interface Plan {
    failed: { members: readonly Member[]; error: ClassifyError }[]
    groups: Group[]
}

/** Nothing that a demo user does may leave the server, and the text of a record goes to the provider. */
async function withoutDemoUsers(db: Db, users: readonly Actor[]): Promise<Actor[]> {
    const kept: Actor[] = []
    for (const user of users) if (!(await isDemoUser(db, user.id))) kept.push(user)
    return kept
}

/** The users who have a request that waits for this step. Those who are left out get nothing. */
async function readMembers(db: Db, { app, requests, step, firstOptions }: StepPayload) {
    const rows = await db.find('core/classifier_requests', {
        where: { id: { _in: requests }, step: { _eq: step } },
        fields: ['user'],
        limit: MOST_USERS,
    })
    if (rows.length === 0) return null
    const active = await activePersons(
        db,
        rows.map(({ user }) => user)
    )
    const users = await withoutDemoUsers(db, active)
    const labelsOf = await readLabels(
        db,
        app,
        users.map(({ id }) => id)
    )
    const requestOf = new Map(rows.map(({ id, user }) => [user, id]))
    const members = users.map((user): Member => {
        const request = requestOf.get(user.id) ?? ''
        const firstOption = firstOptions[request]
        return { request, user, labels: [], needsFull: false, firstOption }
    })
    return { members, labelsOf }
}

type Found = NonNullable<Awaited<ReturnType<typeof readMembers>>>

/** Asks the package who gets which request. A user who is in no part of the plan gets nothing. */
async function planOf(payload: StepPayload, found: Found, attempt: number): Promise<Plan> {
    const { app, stage, failures } = payload
    const { members, labelsOf } = found
    const failAll = (error: ClassifyError): Plan => ({ failed: [{ members, error }], groups: [] })
    const source = findSource(app)
    if (source === undefined) {
        log.warn('classifier.step', 'the package of a classification is gone', { app })
        return failAll('package_gone')
    }
    if (attempt >= STEP_ATTEMPTS) return failAll('interrupted')

    const end = Date.now() + PACKAGE_LIMIT_MS
    const call = { app, source, isLastTry: failures + 1 >= PACKAGE_TRIES }
    const chosen = await optionsOf(
        call,
        members.map(({ user }) => user)
    )
    const optionsById = new Map(chosen.options.map(({ user, options }) => [user.id, options]))
    const withoutOptions = members.filter(({ user }) => !optionsById.has(user.id))
    const failed: Plan['failed'] = [{ members: withoutOptions, error: 'package_failed' }]
    const ready = members.flatMap((member): Member[] => {
        const options = optionsById.get(member.user.id)
        if (options === undefined) return []
        const labels = labelsOf(member.user.id, options.labels)
        // With one label there is no choice
        return labels.length < 2
            ? []
            : [{ ...member, labels, needsFull: options.needsFull ?? false }]
    })
    if (ready.length === 0) return { failed, groups: [] }

    const given = await evidenceOf(call, payload, ready, stage, Math.max(end - Date.now(), 0))
    if (given === null) {
        failed.push({ members: ready, error: 'package_failed' })
        return { failed, groups: [] }
    }
    const { groups, tooLarge, withoutBody } = groupsOf(ready, given, stage)
    failed.push(
        { members: tooLarge, error: 'payload_too_large' },
        // This is the second stage, so the first answer stays and nobody sees the error
        { members: withoutBody, error: 'missing_answer' }
    )
    return { groups, failed }
}

/** The label of the answer that a step has, and the stage that gave it. */
function answerOf(step: ClassifyStep) {
    if ('next' in step) return step.next.first && { ...step.next.first, stage: 'metadata' as const }
    return step.done.error === null ? step.done : null
}

/** What comes next for these groups of a step of `stage`, with the own option of each user for the answer. */
function endingOf(groups: readonly (readonly Member[])[], step: ClassifyStep, stage: string) {
    const answer = answerOf(step)
    const openUser = ({ request, user, labels, firstOption }: Member): OpenUser => {
        const own =
            answer?.stage === stage ? labels.find(({ name }) => name === answer.label) : firstOption
        const open = { request, user: user.id }
        // The payload of a job is JSON, which has no `undefined`
        if (own === undefined) return open
        const { id, label, autoAction } = own
        return { ...open, option: { id, label, autoAction } }
    }
    return { groups: groups.map(members => members.map(openUser)), step } satisfies Ending
}

interface Outcome {
    endings: Ending[]
    /** Writes what the request cost, in the transaction after it. */
    settle?: (tx: Tx) => Promise<void>
}

/** A new key for each run: the users of a job that runs again can be other ones, and the old answer is not for them. */
const newKey = (name: string) => ({ key: `${name}-${crypto.randomUUID()}` })

/** Gives the ids of the users who are at the limit of a person. */
async function takeTurns(db: Db, members: readonly Member[]): Promise<Set<string>> {
    const now = Date.now()
    const over = new Set<string>()
    for (const some of chunksOf(members, USERS_AT_ONCE)) {
        const refused = await db.transaction(async () => {
            const ids: string[] = []
            for (const { user, request } of some) {
                if (!(await takeTurn(kv, user.id, request, now))) ids.push(user.id)
            }
            return ids
        }, newKey('classifier-turns'))
        for (const id of refused) over.add(id)
    }
    return over
}

async function giveTurnsBack(db: Db, members: readonly Member[]) {
    for (const some of chunksOf(members, USERS_AT_ONCE)) {
        await db.transaction(async () => {
            for (const { user, request } of some) await giveTurnBack(kv, user.id, request)
        }, newKey('classifier-turns'))
    }
}

/** Makes the request of a group. */
async function askFor(
    { members, evidence, payload, needsFull }: Group,
    state: StepState,
    end: number,
    db: Db
): Promise<Outcome> {
    const { stage } = state
    const connection = await connect()
    if (connection === null) {
        return { endings: [endingOf([members], endWithout(state, 'unavailable'), stage)] }
    }

    const endings: Ending[] = []
    const needsTurn = stage === 'metadata' && !state.isRepeat
    const over = needsTurn ? await takeTurns(db, members) : new Set<string>()
    const served = members.filter(({ user }) => !over.has(user.id))
    if (over.size > 0) {
        const others = members.filter(({ user }) => over.has(user.id))
        endings.push(endingOf([others], endWithout(state, 'too_many'), stage))
        if (served.length === 0) return { endings }
    }

    const settings = await readClassifierSettings(db)
    const limitMs = Math.min(Math.max(end - Date.now(), SHORTEST_REQUEST_MS), LONGEST_REQUEST_MS)
    const asked = await askInBudget(connection, payload, {
        labels: evidence.labels,
        budgetUsd: settings.budgetUsd,
        limitMs,
        db,
        // Each request is counted, also that of a job that runs again
        options: newKey('classifier'),
    })
    if (needsTurn && !asked?.wasSent) await giveTurnsBack(db, served)
    const step =
        asked === null
            ? endWithout(state, 'budget_exceeded')
            : afterAnswer(state, asked.answer, asked.costUsd, { ...settings, needsFull })
    endings.push(endingOf([served], step, stage))
    return { endings, settle: asked?.settle }
}

async function outcomeOf(
    { stage, isRepeat, failures, first, costUsd }: StepPayload,
    { failed, groups }: Plan,
    end: number,
    db: Db
): Promise<Outcome> {
    const sizeOf = (parts: readonly { members: readonly Member[] }[]) =>
        parts.reduce((total, { members }) => total + members.length, 0)
    // The users who are left have the cost of the steps before
    const count = sizeOf([...failed, ...groups])
    const stateOf = (size: number): StepState => ({
        stage,
        isRepeat,
        failures,
        first,
        costUsd: (costUsd / count) * size,
    })

    const endings = failed
        .filter(({ members }) => members.length > 0)
        .map(({ members, error }) => {
            const state = stateOf(members.length)
            const step =
                error === 'package_failed' ? afterPackageError(state) : endWithout(state, error)
            return endingOf([members], step, stage)
        })
    const [only, ...more] = groups
    if (only === undefined) return { endings }
    if (more.length === 0) {
        const asked = await askFor(only, stateOf(only.members.length), end, db)
        return { ...asked, endings: [...endings, ...asked.endings] }
    }
    const step = { next: stateOf(sizeOf(groups)), delayMs: 0 }
    const parts = groups.map(({ members }) => members)
    return { endings: [...endings, endingOf(parts, step, stage)] }
}

/** The work of this transaction is the same for each number of users. */
async function handOver(tx: Tx, payload: StepPayload, { endings, settle }: Outcome) {
    await settle?.(tx)
    const { app, collection, recordId, requests } = payload
    // A row can be gone or have another step: a newer request took its place
    const open = await tx.find('core/classifier_requests', {
        where: { id: { _in: requests }, step: { _eq: payload.step } },
        fields: ['id'],
        limit: MOST_USERS,
    })
    if (open.length === 0) return
    const step = payload.step + 1
    await tx.batch(
        open.map(({ id }) => ({ update: 'core/classifier_requests', id, set: { step } }))
    )
    const users = endings.flatMap(({ groups }) => groups.flat())
    const goesOn = new Set(users.map(({ request }) => request))
    const gone = requests.filter(id => !goesOn.has(id))
    const end: EndPayload = { app, collection, recordId, step, endings, gone }
    await jobs.enqueue(END_JOB, end)
}

export async function runStep({ payload, job, db }: JobContext<StepPayload>): Promise<void> {
    const end = Date.now() + JOB_TIME_MS
    const found = await readMembers(db, payload)
    // A run before this one came to its end
    if (found === null) return
    const plan = await planOf(payload, found, job.attempt)
    const outcome = await outcomeOf(payload, plan, end, db)
    await db.transaction(tx => handOver(tx, payload, outcome), { key: 'classifier-end-of-step' })
}
