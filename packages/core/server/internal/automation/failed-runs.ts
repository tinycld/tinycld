// A rule that fails many times in a row goes off.

import type { Tx } from 'ferrobase:server'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { ActionResult, Rule } from '@tinycld/core/server/internal/automation/runs'

const FAILED_RUNS_LIMIT = 20

export const isFailed = ({ status }: ActionResult) => status === 'error'

/** Tells the owner that the engine turned the rule off. `notifyUsers` of lane 1e replaces the body: it needs `tx`. */
function tellRuleIsOff(_tx: Tx, rule: Rule, log: EngineServer['log']): void {
    log.warn('automation.rule_off', 'a rule failed too many times and was turned off', {
        ruleId: rule.id,
    })
}

/** Counts the failures in a row. Only a run in which each action failed is one, and a skip is no failure. */
export async function countFailure(
    tx: Tx,
    rule: Rule,
    results: readonly ActionResult[],
    { log }: EngineServer
) {
    // A run by hand of a rule that is off, or one that ended after the rule was turned off
    if (!rule.enabled) return
    const failedRuns = results.every(isFailed) ? (rule.failed_runs ?? 0) + 1 : 0
    // Each write of a rule goes to each client that shows it
    if (failedRuns === (rule.failed_runs ?? 0)) return
    const isOff = failedRuns >= FAILED_RUNS_LIMIT
    await tx.update('core/rules', rule.id, {
        failed_runs: failedRuns,
        ...(isOff && { enabled: false }),
    })
    if (isOff) tellRuleIsOff(tx, rule, log)
}
