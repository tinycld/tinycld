// A rule that is off can run by hand. A save checks a rule with the checks of the packages only while it is on.

import type { Tx } from 'ferrobase:server'
import { ruleChecks } from '@tinycld/core/server/internal/automation/entries'
import {
    checkAction,
    checkConditions,
    checkTrigger,
    parsed,
} from '@tinycld/core/server/internal/automation/rule-checks'
import type { Rule } from '@tinycld/core/server/internal/automation/runs'
import {
    conditionsAstSchema,
    ruleActionsSchema,
    triggerConfigSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'

/**
 * Refuses a rule that is off when a save could not turn it on, with the same reasons. It also checks the parts, which
 * can be older than the packages: a save checks only the parts that change. `db` has full authority of core.
 *
 * The exception is the number of rules of a person (`RULES_OF_PERSON`): a run by hand starts no other rule.
 */
export async function checkOffRule(rule: Rule, db: Tx): Promise<void> {
    const { trigger_ref, trigger_config, conditions, actions } = rule
    checkTrigger(trigger_ref, parsed(triggerConfigSchema, trigger_config ?? {}, 'trigger_config'))
    if (conditions !== null) {
        checkConditions(trigger_ref, parsed(conditionsAstSchema, conditions, 'conditions'))
    }
    for (const [index, action] of parsed(ruleActionsSchema, actions, 'actions').entries()) {
        checkAction(action, action, `actions.${index}`)
    }
    // As the save that turns it on shows it: a check can pass each rule that is off
    for (const check of ruleChecks()) await check({ ...rule, enabled: true }, db)
}
