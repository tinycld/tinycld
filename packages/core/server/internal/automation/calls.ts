// "Run now" and "run again". The rule runs in a job, so the caller finds the end of the run in the history.

import { type Db, kv, type RpcContext, reject, rpc, type Tx } from 'ferrobase:server'
import {
    callArguments,
    refuseGuest,
    refuseNoManager,
} from '@tinycld/core/server/internal/automation/call-checks'
import { startRun } from '@tinycld/core/server/internal/automation/engine'
import { checkOffRule } from '@tinycld/core/server/internal/automation/off-rule'
import type { RunRequest } from '@tinycld/core/server/internal/automation/request-run'
import { knownTrigger, noRecord } from '@tinycld/core/server/internal/automation/rule-checks'
import type { Rule } from '@tinycld/core/server/internal/automation/runs'
import type { RunResponse } from '@tinycld/core/shared/internal/lib/automation/api'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'

const runSchema = z.object({ ruleId: z.string() })
const retrySchema = z.object({ ruleId: z.string(), recordId: z.string() })

const noRule = () => reject('not_found', 'This rule does not exist.')
const notForRecord = () => reject('not_found', 'This rule cannot run again for this record.')

/** The rule, when the caller may run it. */
async function ruleOfCaller(ruleId: string, { user, db }: RpcContext): Promise<Rule> {
    // The read rule hides the personal rule of another person, also from an admin
    const rule = await db.get('core/rules', ruleId)
    if (rule === null) throw noRule()
    if (rule.scope === 'org') refuseNoManager(user)
    return rule
}

// A run that lost its job has no end, and must not hold back the next one for always
const OPEN_MS = 60 * 60 * 1000

/**
 * Starts a run that a person asked for. While the last one for the same rule and record is open, it starts none: a
 * person who presses the button many times must not fill the queue of the jobs.
 *
 * `check` gets the rule as it is in the transaction. It refuses with `reject`.
 */
async function start(
    db: Db,
    { ruleId, record }: Pick<RunRequest, 'ruleId' | 'record'>,
    check: (rule: Rule, tx: Tx) => void | Promise<void>
): Promise<RunResponse> {
    await db.transaction(async tx => {
        const rule = await tx.get('core/rules', ruleId)
        if (rule === null) throw noRule()
        await check(rule, tx)
        const key = `requested-run:${ruleId}:${record?.id ?? ''}`
        const lastId = await kv.get<string>(key)
        const last = lastId === null ? null : await tx.get('core/rule_runs', lastId)
        if (last !== null && last.finished_at === null) return
        const runId = await startRun(tx, { ruleId, record, depth: 0, evenIfOff: !rule.enabled })
        await kv.set(key, runId, { ttl: OPEN_MS })
    })
    return { queued: true }
}

export const automationRun = rpc.define(
    'core.automationRun',
    async (args: { ruleId: string }, ctx) => {
        refuseGuest(ctx.user)
        const { ruleId } = callArguments(runSchema, args)
        await ruleOfCaller(ruleId, ctx)
        // Full authority: no client may write a run
        return start(ctx.admin.db, { ruleId, record: null }, async (rule, tx) => {
            if (!('synthetic' in knownTrigger(rule.trigger_ref).trigger)) {
                throw reject(
                    'not_manual',
                    'Only a rule that runs by hand or on a schedule can run now.'
                )
            }
            if (!rule.enabled) await checkOffRule(rule, tx)
        })
    }
)

function refuseOff({ enabled }: Rule) {
    if (!enabled) throw reject('rule_disabled', 'Turn this rule on to run it again.')
}

/**
 * Only for a record that the rule ran for. The job of the run reads the record, and asks the trigger and the conditions
 * again: core cannot read the collection of another package in a call. So the history says that the record is gone, that
 * the owner of a personal rule may not read it now, or that it does not match now.
 */
export const automationRetry = rpc.define(
    'core.automationRetry',
    async (args: { ruleId: string; recordId: string }, ctx) => {
        refuseGuest(ctx.user)
        const { ruleId, recordId } = callArguments(retrySchema, args)
        const rule = await ruleOfCaller(ruleId, ctx)
        const { trigger } = knownTrigger(rule.trigger_ref)
        if ('synthetic' in trigger) throw noRecord()
        refuseOff(rule)
        const { collection } = trigger
        const [former] = await ctx.db.find('core/rule_runs', {
            where: {
                _and: [
                    { record_id: { _eq: recordId } },
                    { rule: { _eq: ruleId } },
                    { collection: { _eq: collection } },
                ],
            },
            fields: ['id'],
            limit: 1,
        })
        if (former === undefined) throw notForRecord()
        // Full authority: no client may write a run. The caller has the rule and, as `former` shows, a run for the record
        return start(ctx.admin.db, { ruleId, record: { collection, id: recordId } }, refuseOff)
    }
)
