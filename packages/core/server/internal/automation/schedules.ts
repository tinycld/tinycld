// The rules with a schedule. A cron entry is fixed at the load, so one job each minute looks for the rules that are due.

import type { Db } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { requestRun } from '@tinycld/core/server/internal/automation/request-run'
import { type DueRule, dueRules } from '@tinycld/core/server/internal/automation/rule-reads'
import { JOB_TIME, type Rule } from '@tinycld/core/server/internal/automation/runs'
import { mayRead } from '@tinycld/core/server/internal/automation/too-large'
import { nextRun, parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'

export const SCHEDULES_JOB = 'automation-schedules'

export interface SchedulesPayload {
    /** The last rule of the job before. A rule that could not start stays due, and must not hold the others back. */
    after?: string
}

function nextTime({ trigger_config }: Pick<Rule, 'trigger_config'>) {
    const text = (trigger_config as { cron?: unknown } | null)?.cron
    const cron = typeof text === 'string' ? parseCron(text) : null
    return cron === null ? null : nextRun(cron, Date.now())
}

/**
 * Gives the rule its next time and starts its run, in one transaction: so one time never has two runs. It gives false
 * when the server cannot read the schedule, and the rule then has no next time.
 */
function runRule(id: string, at: number, db: Db, server: EngineServer) {
    return db.transaction(
        async tx => {
            const rule = await tx.get('core/rules', id)
            // Another job can have run it, and a person can have changed it
            const due = rule?.next_run_at ?? null
            if (!rule?.enabled || due === null || due > Date.now()) return true
            // After now, also when the server was off for days: one run takes the place of all that it missed
            const next = nextTime(rule)
            await tx.update('core/rules', id, { next_run_at: next })
            if (next === null) return false
            await requestRun(tx, { ruleId: id, record: null, depth: 0 }, server)
            return true
        },
        { key: `schedule-${id}-${at}` }
    )
}

async function startRule(head: DueRule, db: Db, server: EngineServer) {
    const { id: ruleId, at } = head
    try {
        const isRead = !(await mayRead(db, head, server)) || (await runRule(ruleId, at, db, server))
        if (isRead) return
        server.log.warn(
            'automation.schedule',
            'the schedule of a rule cannot be read, so the rule does not run',
            { ruleId }
        )
    } catch (error) {
        server.log.error('automation.schedule', 'a schedule could not start its rule', {
            ruleId,
            ...kindOfError(error),
        })
    }
}

/**
 * When the server ends this job, the next attempt starts at the same place. A rule that has its next time is not due
 * any more, so each attempt comes further.
 */
export async function runDueRules({ after }: SchedulesPayload, db: Db, server: EngineServer) {
    const end = Date.now() + JOB_TIME
    for await (const part of dueRules(db, after)) {
        for (const head of part) {
            await startRule(head, db, server)
            if (Date.now() < end) continue
            const next: SchedulesPayload = { after: head.id }
            // With its own key: a job that runs again can come to another rule
            await db.transaction(() => server.jobs.enqueue(SCHEDULES_JOB, next), {
                key: `schedule-next-${head.id}`,
            })
            return
        }
    }
}
