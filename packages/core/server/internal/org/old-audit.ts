// Deletes the entries of the audit log that are older than the time that the owner set, once each day.
//
// The job deletes with full authority. It skips the rules of `core/audit_logs`, which let no user delete an entry. This
// is safe: it deletes by the date of the entry alone, with a time that only an owner sets (`audit-time-guard.ts`). It
// writes no entry for a delete, which would fill the log again with what it just lost.

import type { Db } from 'ferrobase:server'
import {
    deleteOlderRows,
    type OldRowsPayload,
    type OldRowsServer,
} from '@tinycld/core/server/internal/delete-old'
import { AUDIT_TIME, storedAuditTime } from '@tinycld/core/shared/internal/lib/audit-time'

export const OLD_ENTRIES_JOB = 'audit-old-entries'
const DAY = 24 * 60 * 60 * 1000
/** The most entries that one transaction deletes: far below the 1 s of CPU time of a transaction. */
const BATCH = 100

export async function deleteOldEntries(payload: OldRowsPayload, db: Db, server: OldRowsServer) {
    // Read by each job, so a next job of a long delete stops at a time that the owner made longer
    const [row] = await db.find('core/settings', {
        where: { app: { _eq: AUDIT_TIME.app }, name: { _eq: AUDIT_TIME.name } },
        fields: ['value'],
        limit: 1,
    })
    const days = storedAuditTime(row)
    if (days === null) {
        server.log.error(
            'audit.old_entries',
            'the stored time of the audit log is not valid, so no entry is deleted'
        )
        return
    }
    if (days === 'never') return
    await deleteOlderRows(
        {
            job: OLD_ENTRIES_JOB,
            collection: 'core/audit_logs',
            keptTime: days * DAY,
            batch: BATCH,
            failure: {
                context: 'audit.old_entries',
                message: 'old audit entries could not be deleted',
            },
        },
        payload,
        db,
        server
    )
}
