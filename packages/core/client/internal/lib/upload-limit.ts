import { FerrobaseError } from '@ferrobase/client'
import { withTimeLimit } from '@tinycld/core/client/internal/lib/time-limit'
import type { Db } from '@tinycld/core/client/lib/data'
import { isRecord, isUnreached } from '@tinycld/core/client/lib/errors'
import { log } from '@tinycld/core/client/lib/logger'
import { ServerUnreachableError, untilAborted } from '@tinycld/core/client/lib/server-fetch'

/** The smallest limit that a server can have (`files.maxUploadMb` is 1 or more). */
const FITS_EACH_SERVER = 1024 * 1024

/** The answer is small and comes at once. After this time the upload goes out without it. */
const MAX_ASK_MS = 10_000

/** The last limit in bytes that the server of each `Db` gave. */
const limits = new WeakMap<Db, number>()
/** The questions with no answer yet. Null for an answer that failed. */
const questions = new WeakMap<Db, Promise<number | null>>()

async function askLimit(db: Db): Promise<number> {
    const timeLimit = {
        ms: MAX_ASK_MS,
        signal: db.closed,
        errorAtLimit: () => new ServerUnreachableError('The server gave no limit in time'),
    }
    const answer: unknown = await withTimeLimit(timeLimit, async signal => {
        const response = await db.fetch('/api/files/limits', { signal, isRepeatOfFailure: true })
        if (!response.ok) throw new FerrobaseError('no_limit', `status ${response.status}`)
        return response.json()
    })
    const limit = isRecord(answer) ? answer.maxUploadBytes : undefined
    if (typeof limit !== 'number') throw new FerrobaseError('no_limit', 'no number in the answer')
    return limit
}

async function askAndKeep(db: Db): Promise<number | null> {
    try {
        const limit = await askLimit(db)
        limits.set(db, limit)
        return limit
    } catch (error) {
        // The upload goes out all the same, and the server still refuses a file that is too large
        if (!db.isClosed && !isUnreached(error))
            log.warn('core.upload.limit', 'no limit', { error })
        return null
    } finally {
        questions.delete(db)
    }
}

/** One question for all uploads of a `Db` that wait at the same time. */
function currentLimit(db: Db): Promise<number | null> {
    const question = questions.get(db) ?? askAndKeep(db)
    questions.set(db, question)
    return question
}

/** The limit in bytes when the server would refuse a file of `size`. Null when the file can go out. */
export async function exceededLimit(
    db: Db,
    size: number,
    signal: AbortSignal
): Promise<number | null> {
    // Over the last limit the app asks again, because the operator can raise it
    if (size <= (limits.get(db) ?? FITS_EACH_SERVER)) return null
    // The question is for all uploads, so the abort of one ends only its own wait
    const limit = await untilAborted(currentLimit(db), signal)
    return limit !== null && size > limit ? limit : null
}
