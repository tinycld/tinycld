import './labels-guard'
import { hooks, jobs } from 'ferrobase:server'
import { connect } from '@tinycld/core/server/internal/classifier/connection'
import { provideAvailability } from '@tinycld/core/server/internal/classifier/entries'
import { MOST_USERS } from '@tinycld/core/server/internal/classifier/limits'
import {
    giveResult,
    RESULT_ATTEMPTS,
    RESULT_JOB,
    type ResultPayload,
} from '@tinycld/core/server/internal/classifier/result'
import {
    runStep,
    STEP_ATTEMPTS,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/classifier/run'
import { FIRST_STEP } from '@tinycld/core/server/internal/classifier/steps'

provideAvailability(async () => (await connect()) !== null)

jobs.define<StepPayload>(STEP_JOB, runStep, { attempts: STEP_ATTEMPTS })
jobs.define<ResultPayload>(RESULT_JOB, giveResult, { attempts: RESULT_ATTEMPTS })

// In the transaction of the package: the requests and their job are there together, or not at all. The users of a record
// are in one job, because they can share a request to the provider
hooks.beforeCommit('core/classifier_requests', async ({ changes }) => {
    const added = changes.flatMap(({ operation, record }) =>
        operation === 'create' && record ? [record] : []
    )
    const byRecord = Map.groupBy(added, ({ app, collection, record_id }) =>
        JSON.stringify([app, collection, record_id])
    )
    for (const rows of byRecord.values()) {
        for (let start = 0; start < rows.length; start += MOST_USERS) {
            const part = rows.slice(start, start + MOST_USERS)
            const [row] = part
            if (row === undefined) continue
            const { app, collection, record_id: recordId } = row
            const requests = part.map(({ id }) => id)
            const payload = { app, collection, recordId, requests, ...FIRST_STEP }
            await jobs.enqueue(STEP_JOB, payload satisfies StepPayload)
        }
    }
})
