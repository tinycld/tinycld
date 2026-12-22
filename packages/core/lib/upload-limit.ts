import { FerrobaseError } from '@ferrobase/client'
import type { Db } from '@tinycld/core/lib/data'
import { isRecord, isUnreached } from '@tinycld/core/lib/errors'
import { log } from '@tinycld/core/lib/logger'
import { ServerUnreachableError, untilAborted } from '@tinycld/core/lib/server-fetch'
import { withTimeLimit } from '@tinycld/core/lib/time-limit'

/** The smallest limit that a server can have (`files.maxUploadMb` is 1 or more). */
const FITS_EACH_SERVER = 1024 * 1024

/** The answer is small and comes at once. After this time the upload goes out without it. */
const MAX_ASK_MS = 10_000

/** The limit of the server of each `Db` in bytes. Null for an answer that failed. */
const limits = new WeakMap<Db, Promise<number | null>>()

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

/** One question for all uploads of a `Db`. A failure is not kept: the next upload asks again. */
function limitOf(db: Db): Promise<number | null> {
    const known = limits.get(db)
    if (known !== undefined) return known
    const asked = askLimit(db).catch((error: unknown) => {
        limits.delete(db)
        // The upload goes out all the same, and the server still refuses a file that is too large
        if (!db.isClosed && !isUnreached(error))
            log.warn('core.upload.limit', 'no limit', { error })
        return null
    })
    limits.set(db, asked)
    return asked
}

/** The limit in bytes when the server would refuse a file of `size`. Null when the file can go out. */
export async function exceededLimit(
    db: Db,
    size: number,
    signal: AbortSignal
): Promise<number | null> {
    if (size <= FITS_EACH_SERVER) return null
    // The question is for all uploads, so the abort of one ends only its own wait
    const limit = await untilAborted(limitOf(db), signal)
    return limit !== null && size > limit ? limit : null
}
