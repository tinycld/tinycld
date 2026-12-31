// Deletes old results of the classifier, once each day. The labels that they put on records stay.

import type { Db } from 'ferrobase:server'
import {
    deleteOlderRows,
    type OldRows,
    type OldRowsPayload,
    type OldRowsServer,
} from '@tinycld/core/server/internal/delete-old'

export const OLD_RESULTS_JOB = 'classifier-old-results'

export type OldResultsPayload = OldRowsPayload

// The date is that of the last result: a new one for the same record replaces it
const OLD_RESULTS: OldRows = {
    job: OLD_RESULTS_JOB,
    collection: 'core/classifications',
    keptTime: 90 * 24 * 60 * 60 * 1000,
    // A transaction can take 1 s of CPU time
    batch: 100,
    failure: {
        context: 'classifier.old_results',
        message: 'old classifications could not be deleted',
    },
}

export async function deleteOldResults(payload: OldResultsPayload, db: Db, server: OldRowsServer) {
    await deleteOlderRows(OLD_RESULTS, payload, db, server)
}
