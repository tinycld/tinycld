// The job that sends notifications to the devices of their users.
//
// The row says what became of its push (`push_state`), and which devices still wait for it (`push_devices`). A run sends
// only what has no end, so a job that runs again, for each cause, sends nothing that a device has. The states are in "The
// state of the push" in CONVERSION.md.

import type { Db, PushSendOptions, PushSent, Rec } from 'ferrobase:server'
import { isDemoUser } from '@tinycld/core/server/demo'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { codeOf, readPushRow } from '@tinycld/core/server/internal/notify/bounded-reads'
import type { RecordRef } from '@tinycld/core/server/internal/notify/kinds'
import { pushMessage } from '@tinycld/core/server/internal/notify/push-message'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'
import { MAX_RECORD_PART } from '@tinycld/core/server/internal/notify/request'

export interface PushPayload {
    /** At most `MAX_PUSHES`. */
    ids: string[]
    /** After this time a push does not wait any more. It is not in the row, because the user can change the row. */
    until: number
    /** By id: the tries in earlier jobs. */
    tries?: Record<string, number>
    /** A run with this one was cut, so it has a job of its own. */
    isAfterCut?: boolean
    /** As in the request of these notifications. Not in the row, because the user can change the row. */
    dataPackage?: string
}

export const pushJob = (pkg: string) => `${pkg}.notify.push`

/** All sends of a job start at once, so no push waits for one that gets no answer. A call can have few sends open. */
export const MAX_PUSHES = 8

/** How long a push can wait while the server sends too many. A later one is no news. */
export const PUSH_WAIT_MS = 60 * 60 * 1000

/** The tries of a push that fails. Ferrobase waits 10, 20, 40 and 80 s between them. */
const PUSH_TRIES = 5

/**
 * The runs of a job. A last try whose run is cut leaves no line in the log, so one more run writes it, 160 s later. That
 * run sends nothing: each of its pushes had its tries.
 */
export const PUSH_RUNS = PUSH_TRIES + 1

type PushState = NonNullable<Rec<'core/notifications'>['push_state']>

type PushFields = Partial<Pick<Rec<'core/notifications'>, 'push_state' | 'push_devices'>>

/** Without an end: these go out at the next try. So does a `sent` one with devices that still wait. */
const OPEN_STATES: PushState[] = ['waiting', 'refused', 'no_answer']

/** A device can take 10 s, and so can the job. The job must still write what it did not send. */
const SEND_LIMIT_MS = 8_000

const MARK_AGAIN_MS = 250

/** The server counts its sends in windows of one minute. The random part keeps a crowd from coming back at one time. */
const nextTurnMs = () => 30_000 + Math.random() * 90_000

const endKey = (attempt: number) => `notify-push-ended-${attempt}`

/** For the next run: this one ends with an error, and is not cut. */
const markEnd = (attempt: number, db: Db) =>
    db.transaction(async () => 'ended', { key: endKey(attempt) })

/**
 * Whether the run before this one stopped in the middle: at a limit, at a stop of the server, or at a row that does not
 * fit in its memory. No code runs after such a stop, so only a mark that is absent tells it. A transaction with a key
 * that is stored gives the stored answer.
 */
const isAfterCutRun = async (attempt: number, db: Db) =>
    attempt > 1 && (await db.transaction(async () => 'cut', { key: endKey(attempt - 1) })) === 'cut'

interface Run {
    until: number
    /** The run before this one, or the one that made this job, was cut. */
    isAfterCut: boolean
    dataPackage: string | undefined
    /** The time for the sends ended. What has no result then is tried again. */
    isOver: boolean
    db: Db
    server: NotifyServer
}

/**
 * Writes what became of a push. A device can have the push by now, and without the state it gets it again, so this does
 * not give up at the first error. It is no transaction: while a call has one open, its other sends and timers throw.
 *
 * It reads no row back, because one large row would not fit in the memory of the run.
 */
async function mark(id: string, set: PushFields, run: Pick<Run, 'db' | 'isOver'>): Promise<void> {
    for (;;) {
        // A key of its own: without one, a later run that writes the same value at the same place of the job writes
        // nothing, and the row can have another value by then
        const key = crypto.randomUUID()
        try {
            await run.db.update('core/notifications', id, set, { key, record: false })
            return
        } catch (error) {
            // The user or the package deleted the row during the send
            if (codeOf(error) === 'not_found') return
            if (run.isOver) throw error
            await new Promise(resolve => setTimeout(resolve, MARK_AGAIN_MS))
        }
    }
}

/** What a row with an open push says about it. */
interface Open {
    /** A device of the user has the push. */
    isSent: boolean
    /** Those that still wait for it. Null for all devices of the user. */
    devices: string[] | null
}

/** By id, in the order of the ids, those of `ids` whose push has no end. */
async function readOpen(db: Db, ids: string[]): Promise<Map<string, Open>> {
    const groups = await db.aggregate('core/notifications', {
        where: {
            id: { _in: ids },
            _or: [
                { push_state: { _in: OPEN_STATES } },
                { push_state: { _eq: 'sent' }, push_devices: { _is_null: false } },
            ],
        },
        groupBy: ['id'],
        measures: [
            { fn: 'max', field: 'push_state', as: 'state' },
            { fn: 'max', field: 'push_devices', as: 'devices' },
        ],
    })
    return new Map(
        groups.map(({ group, values }) => {
            const devices = values.devices ? String(values.devices).split(',') : null
            return [String(group[0]), { isSent: values.state === 'sent', devices }]
        })
    )
}

/** `limited` when the server sends too many now. An error is worth another try. */
type Result = 'done' | 'limited'

/** A row with its push. No part of it is large, so that the rows of a run fit in the memory together. */
interface Owed {
    id: string
    type: string
    owner: string
    user: string
    record: RecordRef | null
    isSeen: boolean
    message: PushSendOptions
}

/** Null when the row is gone. */
async function readOwed(db: Db, id: string, open: Open): Promise<Owed | 'too_large' | null> {
    const row = await readPushRow(db, id)
    if (row === null || row === 'too_large') return row
    const { type, package: owner, user, record_collection: collection, record_id: recordId } = row
    const names = [type, owner, collection ?? '', recordId ?? '']
    if (names.some(name => name.length > MAX_RECORD_PART)) return 'too_large'
    const record = collection && recordId ? { collection, id: recordId } : null
    const message = pushMessage(row, open.devices)
    return { id, type, owner, user, record, isSeen: row.isSeen, message }
}

/** It sets `open.isSent` when a device has the push now. */
async function sendOne(
    id: string,
    owed: Owed | 'too_large' | null,
    open: Open,
    isLastTry: boolean,
    run: Run
): Promise<Result> {
    const { until, db, server, dataPackage } = run
    const { log } = server
    // A device that has the push stays in the row, whatever ends the others
    const end = async (state: PushState | null): Promise<Result> => {
        await mark(id, { push_state: open.isSent ? 'sent' : state, push_devices: null }, run)
        return 'done'
    }

    // The package withdrew it
    if (owed === null) return 'done'
    if (owed === 'too_large') {
        const text = 'this notification is over the limits, and its push does not go out'
        log.error('notify.push', text, { notification: id })
        return end('invalid')
    }
    const { type, owner, user, record } = owed
    const extra = { type, user, notification: id }
    if (owed.isSeen) return end(null)
    // It waited too long: the server sent too many, or it was off
    if (Date.now() >= until) {
        log.warn('notify.push', 'this push is too old, and does not go out', extra)
        return end('expired')
    }
    // First of all, so the row says that nothing is known also when the last try has no answer about the access, or when its
    // run ends in the middle. A result writes over it. After a cut too: when the write of this row cuts the run, the
    // device does not get the push again at each try
    if ((isLastTry || run.isAfterCut) && !open.isSent) {
        await mark(id, { push_state: 'no_answer' }, run)
    }
    const decisions = await decideFor(db, owner, { type, userIds: [user], record, dataPackage })
    const decision = decisions.get(user)
    if (decision === 'unknown_kind') {
        const text = 'no package gives this type now, and the push does not go out'
        log.warn('notify.push', text, { ...extra, package: owner })
        return end('invalid')
    }
    if (decision !== 'deliver') return end(null)
    // Nothing of a demo user leaves the server. Last, so that a row that ends before this costs no read
    if (await isDemoUser(db, user)) return end(null)
    // The job tries this one again, so it must not go out now
    if (run.isOver) return 'done'

    let count: PushSent
    try {
        count = await server.push.send(owed.message)
    } catch (error) {
        const code = codeOf(error)
        if (code === 'rate_limited') return 'limited'
        if (code !== 'invalid_request') throw error
        // It is the same at each try
        log.error('notify.push', 'the push is wrong', { ...extra, error: String(error) })
        return end('invalid')
    }
    // `sent` and `gone` are ends. A device that the user registers after the first answer is not in the next try
    const waiting = count.devices.filter(({ result }) => result === 'failed').map(({ id }) => id)
    open.isSent ||= count.devices.some(({ result }) => result === 'sent')
    if (waiting.length === 0) return end('no_device')
    const push_state = open.isSent ? 'sent' : 'refused'
    open.devices = waiting
    await mark(id, { push_state, push_devices: waiting.join() }, run)
    throw new Error(
        open.isSent
            ? 'a device of the user did not get the push'
            : 'no device of the user got the push'
    )
}

/** `attempt` is 1 for the first time that the job runs. */
export async function sendPushes(
    { ids, until, tries = {}, isAfterCut = false, dataPackage }: PushPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    const { jobs, log } = server
    const rows = await readOpen(db, ids)
    const known = [...rows.keys()]
    /** The try of this run, from 1. */
    const tryOf = (id: string) => (tries[id] ?? 0) + attempt
    const open = known.filter(id => tryOf(id) <= PUSH_TRIES)
    /** Their push has its end, so no device waits for it any more. The line is first: a run again writes both. */
    const giveUp = async (lost: string[], error: string) => {
        const none = lost.filter(id => !rows.get(id)?.isSent)
        const some = lost.filter(id => rows.get(id)?.isSent)
        if (none.length > 0) {
            const text = 'these notifications got no push, and core does not try again'
            log.error('notify.push', text, { notifications: none, error })
        }
        if (some.length > 0) {
            const text = 'a device of these users got no push, and core does not try again'
            log.warn('notify.push', text, { notifications: some, error })
        }
        for (const id of lost.filter(id => rows.get(id)?.devices)) {
            await mark(id, { push_devices: null }, { db, isOver: false })
        }
    }
    // Their last try was in the run before this one. That run ended early, or it made this run for the others
    const ended = known.filter(id => tryOf(id) === PUSH_TRIES + 1)
    await giveUp(ended, 'the last try was in an earlier run')

    const isCut = await isAfterCutRun(attempt, db)
    if (isCut && open.length > 1) {
        // One of them can cut each run, and nobody can tell which. So each one goes on in a job of its own
        const split = async () => {
            for (const id of open) {
                const next: PushPayload = {
                    ids: [id],
                    until,
                    tries: { [id]: tryOf(id) - 1 },
                    isAfterCut: true,
                    ...(dataPackage !== undefined && { dataPackage }),
                }
                await jobs.enqueue(pushJob(pkg), next)
            }
        }
        await db.transaction(split, { key: `notify-push-split-${attempt}` })
        return
    }

    // One after the other, so that at most one large answer is in the memory
    const owed = new Map<string, Owed | 'too_large' | null>()
    const openOf = (id: string) => rows.get(id) ?? { isSent: false, devices: null }
    for (const id of open) owed.set(id, await readOwed(db, id, openOf(id)))

    const run: Run = {
        until,
        isAfterCut: isAfterCut || isCut,
        dataPackage,
        isOver: false,
        db,
        server,
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<Result>((_, reject) => {
        timer = setTimeout(() => {
            run.isOver = true
            reject(new Error('the push got no answer in time'))
        }, SEND_LIMIT_MS)
    })
    const results = await Promise.allSettled(
        [...owed].map(([id, one]) =>
            Promise.race([sendOne(id, one, openOf(id), tryOf(id) === PUSH_TRIES, run), limit])
        )
    )
    clearTimeout(timer)

    const failed = open.filter((_, index) => results[index].status === 'rejected')
    const failure = results.find(result => result.status === 'rejected')?.reason
    const again = failed.filter(id => tryOf(id) < PUSH_TRIES)
    const limited = open.filter((_, index) => {
        const result = results[index]
        return result.status === 'fulfilled' && result.value === 'limited'
    })
    if (limited.length > 0) {
        // The limit of the server is no error: the few tries of a job would end before a crowd has its turn. The new job
        // takes also the ones that failed. This job must then end well, because its next run would do the same work
        const counts = [
            ...limited.map(id => [id, tryOf(id) - 1] as const),
            ...again.map(id => [id, tryOf(id)] as const),
        ]
        const next: PushPayload = {
            ids: counts.map(([id]) => id),
            until,
            tries: Object.fromEntries(counts),
            isAfterCut: run.isAfterCut,
            ...(dataPackage !== undefined && { dataPackage }),
        }
        await jobs.enqueue(pushJob(pkg), next, { delay: nextTurnMs() })
    } else if (again.length > 0) {
        await markEnd(attempt, db)
        throw failure
    }
    // Only here, where no other run of this job comes: the next run would write the same line
    const lost = failed.filter(id => tryOf(id) === PUSH_TRIES)
    await giveUp(lost, String(failure))
}
