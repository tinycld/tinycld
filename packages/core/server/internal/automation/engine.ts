// The jobs of the engine, and its place in the hooks of the entries. All state is in rows and in `kv`.

import { cron, hooks, jobs, kv, log, reject, type Tx } from 'ferrobase:server'
import { provideRuleWrites, type RuleWrite } from '@tinycld/core/server/internal/audit/rule-writes'
import {
    BROKEN_TRIGGER_ATTEMPTS,
    BROKEN_TRIGGER_JOB,
    type BrokenTriggerPayload,
    writeBrokenTrigger,
} from '@tinycld/core/server/internal/automation/broken-trigger'
import {
    cleanUp,
    DELETED_OWNER_JOB,
    type DeletedOwnerPayload,
} from '@tinycld/core/server/internal/automation/deleted-owner'
import { DISPATCH_ATTEMPTS, dispatch } from '@tinycld/core/server/internal/automation/dispatch'
import { dryRun } from '@tinycld/core/server/internal/automation/dry-run'
import {
    onUserChange,
    provideDryRun,
    provideEngine,
} from '@tinycld/core/server/internal/automation/entries'
import {
    FAILED_EVENT_ATTEMPTS,
    FAILED_EVENT_JOB,
    type FailedEventPayload,
    writeFailedEvent,
} from '@tinycld/core/server/internal/automation/failed-event'
import {
    endLostRuns,
    LOST_RUNS_JOB,
    type LostRunsPayload,
} from '@tinycld/core/server/internal/automation/lost-runs'
import {
    NOTICE_ATTEMPTS,
    NOTICE_JOB,
    type NoticePayload,
    runNotices,
} from '@tinycld/core/server/internal/automation/notices'
import { checkOffRule } from '@tinycld/core/server/internal/automation/off-rule'
import {
    DISPATCH_JOB,
    type DispatchPayload,
    marksOf,
    onChanges,
} from '@tinycld/core/server/internal/automation/on-changes'
import { PRUNE_JOB, type PrunePayload, prune } from '@tinycld/core/server/internal/automation/prune'
import {
    type RunRequest,
    requestRun,
    START_ATTEMPTS,
    START_JOB,
    type StartPayload,
    startRequested,
} from '@tinycld/core/server/internal/automation/request-run'
import {
    guardStep,
    runStep,
    STEP_ATTEMPTS,
} from '@tinycld/core/server/internal/automation/run-step'
import {
    STEP_GUARD_JOB,
    STEP_JOB,
    type StepPayload,
} from '@tinycld/core/server/internal/automation/runs'
import {
    runDueRules,
    SCHEDULES_JOB,
    type SchedulesPayload,
} from '@tinycld/core/server/internal/automation/schedules'
import {
    TOO_LARGE_ATTEMPTS,
    TOO_LARGE_JOB,
    type TooLargePayload,
    turnOff,
} from '@tinycld/core/server/internal/automation/too-large'
import { notifyAdministrators, notifyUsers } from '@tinycld/core/server/internal/notify'

// The jobs and the marks belong to core, also when the hook of another package calls the engine
const server = { jobs, kv, log, reject, notify: { notifyUsers, notifyAdministrators } }

/** What `provideEngine` gets. Only the tests import it, to run it again for one change. */
export const startRules: Parameters<typeof provideEngine>[0] = (triggers, context) =>
    onChanges(triggers, context, server)

provideEngine(startRules)
provideDryRun(dryRun)

provideRuleWrites(async (collection, changes) => {
    const writes = new Map<string, RuleWrite>()
    for (const [id, { ruleId, owner }] of await marksOf(collection, changes, kv)) {
        if (owner !== undefined) writes.set(id, { rule: ruleId, owner })
    }
    return writes
})

// With durable `after` hooks (G88), Ferrobase finds the function of a run that waits by a hash of its source. The build
// makes the hash only for a call on the `hooks` that the same file imports. So the calls are here, and not in the
// registry, which gets the `hooks` of a package. The packages register later, so the hooks also run when no trigger needs
// them, and then do nothing.
hooks.after('users', 'create', context => onUserChange('create', context))
hooks.after('users', 'update', context => onUserChange('update', context))

jobs.define<DispatchPayload>(
    DISPATCH_JOB,
    ({ payload, job, db }) => dispatch(payload, job.attempt, db, server),
    { attempts: DISPATCH_ATTEMPTS }
)
jobs.define<FailedEventPayload>(
    FAILED_EVENT_JOB,
    ({ payload, job, db }) => writeFailedEvent(payload, job.attempt, db, server),
    { attempts: FAILED_EVENT_ATTEMPTS }
)
jobs.define<BrokenTriggerPayload>(
    BROKEN_TRIGGER_JOB,
    ({ payload, job, db }) => writeBrokenTrigger(payload, job.attempt, db, server),
    { attempts: BROKEN_TRIGGER_ATTEMPTS }
)
jobs.define<StartPayload>(
    START_JOB,
    ({ payload, job, db }) => startRequested(payload, job.attempt, db, { ...server, checkOffRule }),
    { attempts: START_ATTEMPTS }
)
jobs.define<StepPayload>(
    STEP_JOB,
    ({ payload, job, db }) => runStep(payload, job.attempt, db, server),
    { attempts: STEP_ATTEMPTS }
)
jobs.define<StepPayload>(STEP_GUARD_JOB, ({ payload, db }) => guardStep(payload, db, server), {
    attempts: STEP_ATTEMPTS,
})

jobs.define<NoticePayload>(NOTICE_JOB, ({ payload, db }) => runNotices(payload, db, server), {
    attempts: NOTICE_ATTEMPTS,
})
jobs.define<TooLargePayload>(
    TOO_LARGE_JOB,
    ({ payload, job, db }) => turnOff(payload, job.attempt, db, server),
    { attempts: TOO_LARGE_ATTEMPTS }
)
jobs.define<DeletedOwnerPayload>(DELETED_OWNER_JOB, ({ payload, db }) =>
    cleanUp(payload, db, server)
)
jobs.define<SchedulesPayload>(SCHEDULES_JOB, ({ payload, db }) => runDueRules(payload, db, server))
jobs.define<PrunePayload>(PRUNE_JOB, ({ payload, db }) => prune(payload, db, server))
jobs.define<LostRunsPayload>(LOST_RUNS_JOB, ({ payload, job, db }) =>
    endLostRuns(payload, job.attempt, db, server)
)
// In UTC. A time that a stop of the server missed runs one time
cron.schedule(SCHEDULES_JOB, '* * * * *', SCHEDULES_JOB, { payload: {} })
cron.schedule(PRUNE_JOB, '17 3 * * *', PRUNE_JOB, { payload: { isDaily: true } })
cron.schedule(LOST_RUNS_JOB, '37 3 * * *', LOST_RUNS_JOB, { payload: { isDaily: true } })

/** Starts a run of one rule, by hand or by a schedule, and gives its id. `tx` needs full authority of core. */
export const startRun = (tx: Tx, request: RunRequest): Promise<string> =>
    requestRun(tx, request, server)
