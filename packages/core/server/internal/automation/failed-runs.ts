// A rule that fails many times in a row goes off.

import type { Tx } from 'ferrobase:server'
import { kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import { ruleActor } from '@tinycld/core/server/internal/automation/owner'
import type { ActionResult, Rule } from '@tinycld/core/server/internal/automation/runs'
import { fitText } from '@tinycld/core/server/internal/notify/fit-text'
import { rethrowIfMemoryEnded } from '@tinycld/core/server/memory-ended'

export const FAILED_RUNS_LIMIT = 20

type FailureServer = Pick<EngineServer, 'log' | 'notify'>

export const isFailed = ({ status }: ActionResult) => status === 'error'

// The name must not push the end of the text, which says what to do, over the limit of the delivery
const NAME = { characters: 200, bytes: 800 }

const CAUSES = {
    failed: {
        title: 'A rule was turned off',
        text: `failed ${FAILED_RUNS_LIMIT} times in a row and is now off. To turn it on again, go to Settings, Rules.`,
    },
    tooLarge: {
        title: 'A rule was turned off',
        text: 'is too large to run and is now off. To make it smaller and turn it on again, go to Settings, Rules.',
    },
    tooLargeAndOn: {
        title: 'A rule does not run',
        text: 'is too large to run. To make it smaller or delete it, go to Settings, Rules.',
    },
}

/**
 * Tells the owner that the engine does not run the rule any more. It is a part of `tx`, so nobody is told of a write that
 * is undone. `time` is another text for each time that the same rule stops, so that a later one tells again.
 */
export async function tellRuleStopped(
    tx: Tx,
    rule: Pick<Rule, 'id' | 'name' | 'scope' | 'owner'>,
    { cause, time }: { cause: keyof typeof CAUSES; time: string },
    { log, notify }: FailureServer
): Promise<void> {
    log.warn('automation.rule_off', 'the engine does not run a rule any more', {
        ruleId: rule.id,
        cause,
    })
    const { title, text } = CAUSES[cause]
    // No value of a record and no text of an error: core shows the text with no check of the access
    const request = {
        type: 'automation_disabled',
        title,
        body: `“${fitText(rule.name, NAME)}” ${text}`,
        // The page opens the rule
        path: `/a/settings/rules?rule=${rule.id}`,
    }
    const options = { key: `automation_disabled:${rule.id}:${time}` }
    // An owner who lost the role cannot turn a rule of the organization on
    if (rule.scope === 'org' && 'refused' in (await ruleActor(tx, rule))) {
        await notify.notifyAdministrators(request, options)
    } else {
        await notify.notifyUsers([rule.owner], request, options)
    }
}

/**
 * Counts the failures in a row. With actions, only a run in which each action failed is one, and an error that a value of
 * the record can cause is none. Only an action that succeeded sets the count to 0: else a visitor of a public form could
 * keep a dead rule on with runs that are skipped. `rule` is of now, from `tx`.
 */
export async function countFailure(
    tx: Tx,
    rule: Rule,
    results: readonly ActionResult[],
    server: FailureServer
) {
    const isWorking = results.some(({ status }) => status === 'ok')
    const isFailure = results.every(result => isFailed(result) && !result.ofValue)
    if (isWorking || isFailure) await countEnd(tx, rule, isFailure, server)
}

/** As `countFailure`, for a run that ended before its actions. */
export async function countEnd(tx: Tx, rule: Rule, isFailure: boolean, server: FailureServer) {
    // A run by hand of a rule that is off, or one that ended after the rule was turned off
    if (!rule.enabled) return
    const failedRuns = isFailure ? (rule.failed_runs ?? 0) + 1 : 0
    // Each write of a rule goes to each client that shows it
    if (failedRuns === (rule.failed_runs ?? 0)) return
    const isOff = failedRuns >= FAILED_RUNS_LIMIT
    const updated = await tx.update('core/rules', rule.id, {
        failed_runs: failedRuns,
        ...(isOff && { enabled: false }),
    })
    if (!isOff) return
    try {
        await tellRuleStopped(tx, updated, { cause: 'failed', time: `${updated._version}` }, server)
    } catch (error) {
        rethrowIfMemoryEnded(error)
        // `tx` also has the runs of other rules, and a write that fails leaves nothing in it. So `tx` goes on
        server.log.error('automation.rule_off', 'nobody was told of a rule that went off', {
            ruleId: rule.id,
            ...kindOfError(error),
        })
    }
}
