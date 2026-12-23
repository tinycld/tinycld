// The jobs of the engine, and its place in the hooks of the entries. All state is in rows and in `kv`.

import { jobs, kv, log, type Tx } from 'ferrobase:server'
import { dispatch } from '@tinycld/core/server/internal/automation/dispatch'
import { provideEngine } from '@tinycld/core/server/internal/automation/entries'
import {
    DISPATCH_JOB,
    type DispatchPayload,
    onChanges,
} from '@tinycld/core/server/internal/automation/on-changes'
import {
    type RunRequest,
    requestRun,
    START_ATTEMPTS,
    START_JOB,
    type StartPayload,
    startRequested,
} from '@tinycld/core/server/internal/automation/request-run'
import { runStep, STEP_ATTEMPTS } from '@tinycld/core/server/internal/automation/run-step'
import { STEP_JOB, type StepPayload } from '@tinycld/core/server/internal/automation/runs'

// The jobs and the marks belong to core, also when the hook of another package calls the engine
const server = { jobs, kv, log }

provideEngine((triggers, context) => onChanges(triggers, context, server))

jobs.define<DispatchPayload>(DISPATCH_JOB, ({ payload, db }) => dispatch(payload, db, server))
jobs.define<StartPayload>(
    START_JOB,
    ({ payload, job, db }) => startRequested(payload, job.attempt, db, server),
    { attempts: START_ATTEMPTS }
)
jobs.define<StepPayload>(
    STEP_JOB,
    ({ payload, job, db }) => runStep(payload, job.attempt, db, server),
    { attempts: STEP_ATTEMPTS }
)

/** Starts a run of one rule, by hand or by a schedule, and gives its id. `tx` needs full authority of core. */
export const startRun = (tx: Tx, request: RunRequest): Promise<string> =>
    requestRun(tx, request, server)
