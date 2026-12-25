import './labels-guard'
import './settings-guard'
import { cron, jobs, log, newId } from 'ferrobase:server'
import { connect } from '@tinycld/core/server/internal/classifier/connection'
import { END_ATTEMPTS, runEnd } from '@tinycld/core/server/internal/classifier/end'
import { provideCore } from '@tinycld/core/server/internal/classifier/entries'
import {
    endLostRequests,
    LOST_JOB,
    type LostPayload,
} from '@tinycld/core/server/internal/classifier/lost'
import {
    deleteOldResults,
    OLD_RESULTS_JOB,
    type OldResultsPayload,
} from '@tinycld/core/server/internal/classifier/old-results'
import {
    giveResult,
    RESULT_ATTEMPTS,
    RESULT_JOB,
    type ResultPayload,
} from '@tinycld/core/server/internal/classifier/result'
import { runStep, STEP_ATTEMPTS } from '@tinycld/core/server/internal/classifier/run'
import { FIRST_STEP } from '@tinycld/core/server/internal/classifier/steps'
import {
    END_JOB,
    type EndPayload,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/classifier/works'

// The `jobs` are those of core, also when a package calls the function
provideCore({
    isAvailable: async () => (await connect()) !== null,
    newId,
    async start(record, requests) {
        const payload = { ...record, requests, firstOptions: {}, ...FIRST_STEP, step: 0 }
        await jobs.enqueue(STEP_JOB, payload satisfies StepPayload)
    },
})

jobs.define<StepPayload>(STEP_JOB, runStep, { attempts: STEP_ATTEMPTS })
jobs.define<EndPayload>(END_JOB, runEnd, { attempts: END_ATTEMPTS })
jobs.define<ResultPayload>(RESULT_JOB, giveResult, { attempts: RESULT_ATTEMPTS })
jobs.define<LostPayload>(LOST_JOB, endLostRequests)
jobs.define<OldResultsPayload>(OLD_RESULTS_JOB, ({ payload, db }) =>
    deleteOldResults(payload, db, { jobs, log })
)
// In UTC. A time that a stop of the server missed runs one time
cron.schedule(LOST_JOB, '57 3 * * *', LOST_JOB, { payload: {} })
cron.schedule(OLD_RESULTS_JOB, '47 3 * * *', OLD_RESULTS_JOB, { payload: {} })
