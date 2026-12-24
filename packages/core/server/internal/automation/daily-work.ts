// Tells the administrators of a job of each day that does not come to its end.
//
// The server can end a job with no error that code can catch, such as when its memory is full. Then the job stops at the
// same place each day, only the log has it, and the rows stay for ever.

import type { Db } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { NO_END_TYPE } from '@tinycld/core/server/internal/notify/kinds'

/** One bad day is no reason for a notice: the next day does the work. */
const MOST_DAYS = 3
/** Longer than the time between two starts, also when the server was off for days. */
const MARK_TTL_MS = 30 * 24 * 60 * 60 * 1000

export interface DailyWork {
    name: string
    title: string
    body: string
}

interface Mark {
    /** The starts since the last end. */
    starts: number
    isTold: boolean
}

const keyOf = ({ name }: DailyWork) => `automation.daily-work:${name}`

/** Call it in the first job of the day. An error of the mark or of the notice does not stop the work. */
export async function noteStart(
    work: DailyWork,
    db: Db,
    { kv, log, notify }: Pick<EngineServer, 'kv' | 'log' | 'notify'>
): Promise<void> {
    const key = keyOf(work)
    const options = { ttl: MARK_TTL_MS }
    try {
        // With a key: the tries of one job are one start
        const { starts, isTold } = await db.transaction(
            async () => {
                const { starts, isTold } = (await kv.get<Mark>(key)) ?? { starts: 0, isTold: false }
                await kv.set(key, { starts: starts + 1, isTold }, options)
                return { starts, isTold }
            },
            { key: 'daily-work-starts' }
        )
        if (starts < MOST_DAYS || isTold) return
        await db.transaction(
            async () => {
                await kv.set(key, { starts: starts + 1, isTold: true }, options)
                await notify.notifyAdministrators({
                    type: NO_END_TYPE,
                    title: work.title,
                    body: work.body,
                })
            },
            { key: 'daily-work-has-no-end' }
        )
    } catch (error) {
        log.error('automation.daily_work', 'the start of a daily job could not be noted', {
            work: work.name,
            ...kindOfError(error),
        })
    }
}

/** Call it when the work of the day is done and nothing was left. */
export const noteEnd = (work: DailyWork, { kv }: Pick<EngineServer, 'kv'>) => kv.delete(keyOf(work))
