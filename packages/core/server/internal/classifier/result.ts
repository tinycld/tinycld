// The job of core that gives a saved result to its package, for one user.

import { type Db, type JobContext, log } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { activePersons } from '@tinycld/core/server/internal/automation/owner'
import { PACKAGE_LIMIT_MS } from '@tinycld/core/server/internal/classifier/call-package'
import { type ClassifiedRecord, findSource } from '@tinycld/core/server/internal/classifier/entries'
import type { UserResult } from '@tinycld/core/server/internal/classifier/save'
import { withinTime } from '@tinycld/core/server/internal/time-limit'

export const RESULT_JOB = 'classifier-result'
export const RESULT_ATTEMPTS = 5

export interface ResultPayload extends ClassifiedRecord, UserResult {
    app: string
    /** The time of the saved row. */
    created: number
}

/** The user reads it in the row, so it is no free text. */
const ACTION_NAME = /^[\w.:-]{1,64}$/

/** The row that the user has for the record of the payload now. A newer result can have taken it. */
async function rowOf(db: Pick<Db, 'find'>, payload: ResultPayload) {
    const { collection, recordId, user } = payload
    const [row] = await db.find('core/classifications', {
        where: {
            collection: { _eq: collection },
            record_id: { _eq: recordId },
            user: { _eq: user },
        },
        fields: ['created', 'real_created'],
        limit: 1,
    })
    return row
}

/**
 * Whether the package must still hear of the payload: a preview while the row is its own, and a real result while no
 * newer real one came. A preview only shows, so it takes no real result away from the package, and a real result that
 * was replaced does not come back with it.
 */
async function isWanted(db: Pick<Db, 'find'>, payload: ResultPayload) {
    const row = await rowOf(db, payload)
    return (payload.preview ? row?.created : row?.real_created) === payload.created
}

export async function giveResult({ payload, job, db }: JobContext<ResultPayload>): Promise<void> {
    const { app, collection, recordId, result, preview } = payload
    const source = findSource(app)
    if (source === undefined) {
        if (result.error === 'package_gone') return
        log.warn('classifier.result', 'the package of a result is gone', { app })
        return
    }
    const [user] = await activePersons(db, [payload.user])
    if (user === undefined || !(await isWanted(db, payload))) return

    let action: unknown
    try {
        action = await withinTime<unknown>(PACKAGE_LIMIT_MS, () =>
            source.onResult({ collection, recordId, user, result, preview })
        )
    } catch (error) {
        const kind = kindOfError(error)
        if (job.attempt < RESULT_ATTEMPTS) {
            // Not the error itself: the server writes its text to the log, and it can have a text of the record
            throw new Error(`onResult of ${app} failed: ${Object.values(kind).join(' ')}`)
        }
        log.error('classifier.result', 'a package could not use a result', { app, ...kind })
        return
    }
    // A later run can have nothing more to do, and the action of the first one stays
    if (action === undefined || action === null) return
    if (typeof action !== 'string' || !ACTION_NAME.test(action)) {
        log.warn('classifier.result', 'the name of an action has a wrong form', { app })
        return
    }
    await db.transaction(
        async tx => {
            const row = await rowOf(tx, payload)
            // Only on the row of this result: the action is not of the result that took its place
            if (row?.created !== payload.created) return
            await tx.update('core/classifications', row.id, { applied_action: action })
        },
        // An own key, so that the writes of the package keep their numbers
        { key: 'classifier-applied-action' }
    )
}
