// The job that sends notifications to the devices of their users.
//
// The row says what became of its push (`push_state`). A run sends only what has no end, so a job that runs again, for
// each cause, sends nothing that a device has. The states are in "The state of the push" in CONVERSION.md.

import type { Db, Rec } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { pushMessage } from '@tinycld/core/server/internal/notify/push-message'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'

export interface PushPayload {
    /** At most the 100 values of one `_in`. */
    ids: string[]
    /** After this time a push does not wait any more. It is not in the row, because the user can change the row. */
    until: number
}

export const pushJob = (pkg: string) => `${pkg}.notify.push`

/** How long a push can wait while the server sends too many. A later one is no news. */
export const PUSH_WAIT_MS = 60 * 60 * 1000

/** The runs of a job that fails. Ferrobase waits 10, 20, 40 and 80 s between them. */
export const PUSH_TRIES = 5

type PushState = NonNullable<Rec<'core/notifications'>['push_state']>

/** Without an end: these go out at the next run. */
const OPEN_STATES: PushState[] = ['waiting', 'refused', 'no_answer']

/** The most sends that a call can have open. */
const OPEN_SENDS = 8

/** A device can take 10 s, and so can the job. The job must still write what it did not send. */
const SEND_LIMIT_MS = 8_000

/** A send that starts later than this can pass the 10 s of the job. The rest goes in a new job. */
const START_LIMIT_MS = 1_500

const MARK_AGAIN_MS = 250

/** The server counts its sends in windows of one minute. The random part keeps a crowd from coming back at one time. */
const nextTurnMs = () => 30_000 + Math.random() * 90_000

const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

interface Run {
    until: number
    attempt: number
    db: Db
    server: NotifyServer
}

/**
 * Writes the state of a notification. The key is of the job, so a later run needs another one: with the same key it would
 * write nothing. This is no transaction: while a call has one open, its other sends and timers throw.
 */
async function mark(id: string, push_state: PushState | null, key: string, db: Db) {
    try {
        await db.update('core/notifications', id, { push_state }, { key })
    } catch (error) {
        // The user or the package deleted the row during the send
        if (codeOf(error) !== 'not_found') throw error
    }
}

/** `limited` when the server sends too many now. An error is worth another try. */
type Result = 'done' | 'limited'

interface Turn {
    isOver: boolean
}

/** Sends one notification, in the time that the job has for it. */
async function sendInTime(id: string, run: Run): Promise<Result> {
    const turn: Turn = { isOver: false }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<Result>((_, reject) => {
        timer = setTimeout(() => {
            turn.isOver = true
            reject(new Error('the push got no answer in time'))
        }, SEND_LIMIT_MS)
    })
    try {
        return await Promise.race([sendOne(id, turn, run), limit])
    } finally {
        clearTimeout(timer)
    }
}

async function sendOne(id: string, turn: Turn, run: Run): Promise<Result> {
    const { until, attempt, db, server } = run
    const { log } = server
    const markOne = (state: PushState | null) => mark(id, state, `push-${attempt}-${id}`, db)

    const row = await db.get('core/notifications', id)
    // The package withdrew it
    if (row === null) return 'done'
    const { type, package: owner, user, record_collection: collection, record_id: recordId } = row
    const extra = { type, user, notification: id }
    if (row.is_read || row.is_dismissed) {
        await markOne(null)
        return 'done'
    }
    // It waited too long: the server sent too many, or it was off
    if (Date.now() >= until) {
        log.warn('notify.push', 'this push is too old, and does not go out', extra)
        await markOne('expired')
        return 'done'
    }
    const record = collection && recordId ? { collection, id: recordId } : null
    const decisions = await decideFor(db, owner, { type, userIds: [user], record })
    const decision = decisions.get(user)
    if (decision === 'unknown_kind') {
        const text = 'no package gives this type now, and the push does not go out'
        log.warn('notify.push', text, { ...extra, package: owner })
        return 'done'
    }
    if (decision !== 'deliver') {
        await markOne(null)
        return 'done'
    }
    // The job tries this one again, so it must not go out now
    if (turn.isOver) return 'done'

    const { state, error } = await sendToDevices(row, extra, server)
    if (state === 'limited') return 'limited'
    // A device can have the push now. When this write fails, the next run sends it again, so it does not give up at once
    for (;;) {
        try {
            await markOne(state)
            break
        } catch (failure) {
            if (turn.isOver) throw failure
            await new Promise(resolve => setTimeout(resolve, MARK_AGAIN_MS))
        }
    }
    if (error !== undefined) throw error
    return 'done'
}

interface Sent {
    state: PushState | 'limited'
    /** For a push that is worth another try. */
    error?: Error
}

async function sendToDevices(
    row: Rec<'core/notifications'>,
    extra: object,
    { log, push }: NotifyServer
): Promise<Sent> {
    try {
        const { sent, failed } = await push.send(pushMessage(row))
        // With one device that has it, another try would show it again there. The others stay without, and the row is there
        if (sent > 0) return { state: 'sent' }
        if (failed === 0) return { state: 'no_device' }
        return { state: 'refused', error: new Error('no device of the user got the push') }
    } catch (error) {
        const code = codeOf(error)
        if (code === 'rate_limited') return { state: 'limited' }
        if (code !== 'invalid_request') throw error
        // It is the same at each try
        log.error('notify.push', 'the push is refused', { ...extra, error: String(error) })
        return { state: 'refused' }
    }
}

/** `attempt` is 1 for the first time that the job runs. */
export async function sendPushes(
    { ids, until }: PushPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    const { jobs, log } = server
    const open = await db.find('core/notifications', {
        where: { id: { _in: ids }, push_state: { _in: OPEN_STATES } },
    })
    const queue = open.map(({ id }) => id)
    const isLast = attempt >= PUSH_TRIES
    // Before the sends: when also this run ends in the middle, the row still says that nothing is known
    if (isLast) {
        await Promise.all(queue.map(id => mark(id, 'no_answer', `push-last-${id}`, db)))
    }

    const run: Run = { until, attempt, db, server }
    const end = Date.now() + START_LIMIT_MS
    const failed: string[] = []
    let failure: unknown
    let isLimited = false
    const sendNext = async () => {
        while (!isLimited && Date.now() < end) {
            const id = queue.shift()
            if (id === undefined) return
            try {
                if ((await sendInTime(id, run)) === 'done') continue
                isLimited = true
                queue.push(id)
            } catch (error) {
                failure = error
                failed.push(id)
            }
        }
    }
    await Promise.all(Array.from({ length: OPEN_SENDS }, sendNext))

    if (queue.length > 0) {
        // The next job takes all that is left. This job must then end well, because its next run would do the same work.
        // The limit of the server is no error: the few tries of a job would end before a crowd has its turn
        const rest: PushPayload = { ids: [...queue, ...failed], until }
        await jobs.enqueue(pushJob(pkg), rest, { delay: isLimited ? nextTurnMs() : 0 })
        return
    }
    if (failed.length === 0) return
    if (!isLast) throw failure
    const text = 'these notifications got no push, and core does not try again'
    log.error('notify.push', text, { notifications: failed, error: String(failure) })
}
