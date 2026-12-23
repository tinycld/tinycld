import {
    addEntries,
    addRuleCheck,
    type RuleCheck,
} from '@tinycld/core/server/internal/automation/entries'
import type { AutomationParts } from '@tinycld/core/server/internal/automation/parts'
import type { AutomationDefinitions } from '@tinycld/core/shared/lib/automation/types'

export { recipientParams } from '@tinycld/core/server/internal/automation/entries'
export type {
    ActionContext,
    ActionParts,
    ActionTx,
    AutomationParts,
    DynamicField,
    FieldShape,
    FieldsContext,
    FilesContext,
    ReadContext,
    Role,
    Row,
    RunOutcome,
    SchemaShape,
    TriggerFile,
    TriggerParts,
} from '@tinycld/core/server/internal/automation/parts'

/**
 * Gives the triggers and actions of a package to the rules. Call it one time, at the top of the server entry of the
 * package, with its own objects of `ferrobase:server`. An error in an entry stops the load of the server code.
 */
export function provideAutomation(
    pkg: string,
    definitions: AutomationDefinitions,
    parts: AutomationParts
): void {
    addEntries(pkg, definitions, parts)
}

/**
 * Adds a check of the rules that users save, such as one that asks for proof of work. Call it at the top of the server
 * entry of the package. The check runs for each write of a user that leaves a rule on, also the one that turns it on,
 * in the transaction of the write, on the row as it is stored: a secret is not in it. It refuses with `reject`. `db` is
 * the one of core, with full authority. It does not run for a write that leaves the rule off (`enabled` false), so that
 * a user can always turn a rule off. A write of a job or of an `after` hook has no user, and no check runs for it.
 *
 * No write checks a rule that is off, but "Run now" can start it. So the check runs then too, in the call and again in
 * the job of the run, and it gets the rule with `enabled` true.
 */
export function provideRuleCheck(check: RuleCheck): void {
    addRuleCheck(check)
}
