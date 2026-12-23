// The job that sends notifications to the devices of their users.

import type { Db } from 'ferrobase:server'
import type { NotifyServer } from '@tinycld/core/server/internal/notify/bind'
import { pushMessage } from '@tinycld/core/server/internal/notify/push-message'
import { decideFor } from '@tinycld/core/server/internal/notify/recipient'

export interface PushPayload {
    /** At most `MAX_PUSHES`. */
    ids: string[]
    /** After this time a push does not wait any more. It is not in the row, because the user can change the row. */
    until: number
}

export const pushJob = (pkg: string) => `${pkg}.notify.push`

/** How long a push can wait while the server sends too many. A later one is no news. */
export const PUSH_WAIT_MS = 60 * 60 * 1000

/** A call can have 8 sends open, and all sends of a job run at one time. */
const MAX_PUSHES = 8

/** A device can take 10 s, and so can the job. The job must still write what it did not send. */
const SEND_LIMIT_MS = 8_000

/** As the first wait of a job that failed. */
const RETRY_MS = 10_000

/** The server counts its sends in windows of one minute. The random part keeps a crowd from coming back at one time. */
const nextTurnMs = () => 30_000 + Math.random() * 90_000

/** Makes the jobs for these notifications. In a transaction, they exist only after the commit. */
export async function enqueuePushes(
    ids: readonly string[],
    until: number,
    pkg: string,
    { jobs }: NotifyServer,
    { delay = 0, size = MAX_PUSHES } = {}
): Promise<void> {
    for (let start = 0; start < ids.length; start += size) {
        const payload: PushPayload = { ids: ids.slice(start, start + size), until }
        // The key has at most 255 bytes, and 8 ids have 215
        await jobs.enqueue(pushJob(pkg), payload, { delay, key: payload.ids.join(',') })
    }
}

const codeOf = (error: unknown) =>
    error instanceof Error && 'code' in error ? error.code : undefined

/** `later` when the server sends too many now. An error is worth another attempt. */
type Result = 'done' | 'later'

interface Turn {
    isSending: boolean
    isOver: boolean
}

/** Sends one notification, in the time that the job has for it. */
async function sendInTime(
    id: string,
    until: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<Result> {
    const turn: Turn = { isSending: false, isOver: false }
    let timer: ReturnType<typeof setTimeout> | undefined
    const limit = new Promise<Result>((resolve, reject) => {
        timer = setTimeout(() => {
            turn.isOver = true
            if (!turn.isSending) return reject(new Error('the push did not start in time'))
            // The first send can still reach the device, and with a second one it would sound two times. The row is there.
            const text = 'the answer of the push took too long, and it is not sent again'
            server.log.warn('notify.push', text, { notification: id })
            resolve('done')
        }, SEND_LIMIT_MS)
    })
    try {
        return await Promise.race([sendOne(id, until, turn, db, pkg, server), limit])
    } finally {
        clearTimeout(timer)
    }
}

async function sendOne(
    id: string,
    until: number,
    turn: Turn,
    db: Db,
    pkg: string,
    { log, push }: NotifyServer
): Promise<Result> {
    const row = await db.get('core/notifications', id)
    // The user saw it, or the package withdrew it
    if (row === null || row.is_read || row.is_dismissed) return 'done'
    const { type, user, record_collection: collection, record_id: recordId } = row
    const extra = { type, user, notification: id }
    // It waited too long: the server sent too many, or it was off
    if (Date.now() >= until) {
        log.warn('notify.push', 'this push is too old, and does not go out', extra)
        return 'done'
    }
    const record = collection && recordId ? { collection, id: recordId } : null
    const decisions = await decideFor(db, pkg, { type, userIds: [user], record })
    if (decisions.get(user) !== 'deliver' || turn.isOver) return 'done'

    turn.isSending = true
    try {
        const { sent, failed } = await push.send(pushMessage(row))
        // When one device has it, another attempt would sound again on that one. The others stay without, and the row is
        // there. When all failed, no device has it: a device whose service gives no answer fails only after 10 s, and
        // this wait ends before that.
        if (sent === 0 && failed > 0) throw new Error('no device of the user got the push')
    } catch (error) {
        const code = codeOf(error)
        if (code === 'invalid_request') {
            // It is the same at each attempt
            log.error('notify.push', 'the push is refused', { ...extra, error: String(error) })
            return 'done'
        }
        if (code === 'rate_limited') return 'later'
        throw error
    }
    return 'done'
}

/** `attempt` is 1 for the first time that the job runs. */
export async function sendPushes(
    { ids, until }: PushPayload,
    attempt: number,
    db: Db,
    pkg: string,
    server: NotifyServer
): Promise<void> {
    if (attempt > 1 && ids.length > 1) {
        // The server stopped in the first attempt
        await enqueuePushes(ids, until, pkg, server, { size: 1 })
        return
    }
    const results = await Promise.allSettled(ids.map(id => sendInTime(id, until, db, pkg, server)))
    const idsWhere = (isOne: (result: (typeof results)[number]) => boolean) =>
        ids.filter((_, index) => {
            const result = results[index]
            return result !== undefined && isOne(result)
        })

    // Not an error of the job: its few attempts would end before a crowd has its turn
    const later = idsWhere(result => result.status === 'fulfilled' && result.value === 'later')
    await enqueuePushes(later, until, pkg, server, { delay: nextTurnMs() })

    const failed = idsWhere(result => result.status === 'rejected')
    if (failed.length === 0) return
    if (ids.length > 1) {
        // A job that fails runs again for all of its ids, also for a push that a device has
        await enqueuePushes(failed, until, pkg, server, { size: 1, delay: RETRY_MS })
        return
    }
    const [result] = results
    if (result?.status === 'rejected') throw result.reason
}
