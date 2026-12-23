// The rules with a schedule. A cron entry is fixed at the load, so one job each minute looks for the rules that are due.

import type { Db } from 'ferrobase:server'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { requestRun } from '@tinycld/core/server/internal/automation/request-run'
import { JOB_TIME, type Rule } from '@tinycld/core/server/internal/automation/runs'
import { nextRun, parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'

export const SCHEDULES_JOB = 'automation-schedules'
const BATCH = 100

export interface SchedulesPayload {
    /** The last rule of the batch before. A rule that could not start stays due, and must not hold the others back. */
    after?: { at: number; id: string }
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

export async function runDueRules({ after }: SchedulesPayload, db: Db, server: EngineServer) {
    const end = Date.now() + JOB_TIME
    const isLater = after && {
        _or: [
            { next_run_at: { _gt: after.at } },
            { _and: [{ next_run_at: { _eq: after.at } }, { id: { _gt: after.id } }] },
        ],
    }
    const due = await db.find('core/rules', {
        where: {
            _and: [
                { enabled: { _eq: true } },
                { next_run_at: { _lte: Date.now() } },
                ...(isLater ? [isLater] : []),
            ],
        },
        orderBy: [
            { field: 'next_run_at', direction: 'asc' },
            { field: 'id', direction: 'asc' },
        ],
        limit: BATCH,
    })
    let done = 0
    for (const { id: ruleId, next_run_at } of due) {
        try {
            const isRead = await runRule(ruleId, Number(next_run_at), db, server)
            if (!isRead) {
                server.log.warn(
                    'automation.schedule',
                    'the schedule of a rule cannot be read, so the rule does not run',
                    { ruleId }
                )
            }
        } catch (error) {
            server.log.error('automation.schedule', 'a schedule could not start its rule', {
                ruleId,
                error: String(error),
            })
        }
        done += 1
        if (Date.now() >= end) break
    }
    const last = due[done - 1]
    const hasMore = done < due.length || due.length === BATCH
    if (!hasMore || !last) return
    const next: SchedulesPayload = { after: { at: Number(last.next_run_at), id: last.id } }
    // With its own key: a job that runs again can find another batch
    await db.transaction(() => server.jobs.enqueue(SCHEDULES_JOB, next), {
        key: `schedule-next-${last.id}`,
    })
}
