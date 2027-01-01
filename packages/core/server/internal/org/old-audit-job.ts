// Apart from the work of the job, so that a test can import that work outside the server.

import { cron, jobs, log } from 'ferrobase:server'
import type { OldRowsPayload } from '@tinycld/core/server/internal/delete-old'
import { deleteOldEntries, OLD_ENTRIES_JOB } from '@tinycld/core/server/internal/org/old-audit'

jobs.define<OldRowsPayload>(OLD_ENTRIES_JOB, ({ payload, db }) =>
    deleteOldEntries(payload, db, { jobs, log })
)
cron.schedule(OLD_ENTRIES_JOB, '27 3 * * *', OLD_ENTRIES_JOB, { payload: {} })
