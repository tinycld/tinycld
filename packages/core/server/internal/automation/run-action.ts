// One action of a run, as the owner of the rule.

import type { Tx } from 'ferrobase:server'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import { type Entry, findAction } from '@tinycld/core/server/internal/automation/entries'
import { markedTransaction } from '@tinycld/core/server/internal/automation/marked-tx'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import type { ActionContext, Row } from '@tinycld/core/server/internal/automation/parts'
import type { ActionResult, PlannedField } from '@tinycld/core/server/internal/automation/runs'
import type { RuleActionItem } from '@tinycld/core/shared/internal/lib/automation/api'

/** One action of a run, with all that it needs. Its values are those that the owner of the rule may see. */
export interface PlannedStep {
    runId: string
    /** The place of the action in the rule. */
    index: number
    /**
     * The params are as stored. In place of a secret there is a mark: `ruleSecret` gives the secret for the ids of the
     * rule and `uid`.
     */
    action: RuleActionItem
    rule: { id: string; name: string; scope: 'personal' | 'org' }
    owner: Actor
    trigger: { ref: string; collection: string | null }
    record: Row | null
    /** The values for the placeholders. Null for a run with no record. */
    fields: readonly PlannedField[] | null
    depth: number
    server: EngineServer
    /**
     * Writes the result and starts the next step. An action that writes in a transaction calls it at the end of this
     * transaction, so that there is no write with no result. The engine calls it for each other action. A second call
     * does nothing.
     */
    finish(tx: Tx, result: ActionResult): Promise<void>
}

// A job has 10 s, and the result must still be written
const ACTION_LIMIT_MS = 8_000
const MAX_MESSAGE = 500

class SkippedAction extends Error {}
class ActionTimeLimit extends Error {}

/** What the history shows. The text of an error of the server or of a defect goes only to the log. */
function messageOf(error: unknown): string | undefined {
    if (error instanceof SkippedAction) return error.message
    if (error instanceof ActionTimeLimit) return 'The action took too long.'
    if (!(error instanceof Error)) return undefined
    const code = 'code' in error ? error.code : undefined
    if (code === 'rule_denied') return 'The author of this rule may not do this.'
    if (code === 'not_found') {
        return 'The record does not exist, or the author of this rule may not see it.'
    }
    const isOfAction = code === 'rejected' || (code === undefined && error.name === 'Error')
    return isOfAction ? (error.message.split('\n')[0] ?? '').slice(0, MAX_MESSAGE) : undefined
}

const notBuilt = (name: string) => async (): Promise<never> => {
    throw new Error(`${name} is not built`)
}

function contextOf(step: PlannedStep, { parts }: Entry, signal: AbortSignal): ActionContext {
    const { action, rule, owner, trigger, record, depth, server } = step
    const params = Object.entries(action.params).map(([key, value]) => [key, String(value)])
    const db = parts.server.db.as(owner)
    return {
        rule,
        owner,
        trigger,
        params: Object.fromEntries(params),
        record,
        db: {
            get: (collection, id) => db.get(collection, id),
            find: (collection, query) => db.find(collection, query),
        },
        signal,
        async write(run) {
            // After the limit, the run has its result, which says that the action did not end
            signal.throwIfAborted()
            const mark = { ruleId: rule.id, depth }
            return markedTransaction({ db: parts.server.db, owner, mark, server }, async marked => {
                const answer = await run(marked)
                signal.throwIfAborted()
                return answer
            })
        },
        files: notBuilt('files'),
        row: notBuilt('row'),
        skip(reason) {
            throw new SkippedAction(reason)
        },
    }
}

export async function runAction(step: PlannedStep): Promise<ActionResult> {
    const { ref } = step.action
    const found = findAction(ref)
    if (found === undefined) {
        return { ref, status: 'error', message: 'This action is not available.' }
    }
    const { entry, action } = found
    const run = ownValue(entry.parts.actions, action.id)?.run
    if (run === undefined) {
        return { ref, status: 'error', message: 'This server cannot run this action.' }
    }
    const limit = new AbortController()
    const { signal } = limit
    const timer = setTimeout(() => limit.abort(new ActionTimeLimit()), ACTION_LIMIT_MS)
    // An action can ignore the signal, and the run must still get its result
    const end = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    try {
        await Promise.race([run(contextOf(step, entry, signal)), end])
        return { ref, status: 'ok' }
    } catch (error) {
        const message = messageOf(error)
        if (message === undefined) {
            step.server.log.error('automation.action', 'an action failed', {
                ruleId: step.rule.id,
                action: ref,
                error: String(error),
            })
        }
        return {
            ref,
            status: error instanceof SkippedAction ? 'skipped' : 'error',
            message: message ?? 'The action failed.',
        }
    } finally {
        clearTimeout(timer)
    }
}
