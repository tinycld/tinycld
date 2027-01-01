// One action of a run, as the owner of the rule.

import type { Address, Db, Tx } from 'ferrobase:server'
import {
    AnswerToValue,
    checkRecords,
    type Escapes,
    type FoundAction,
    filledParams,
    hasValue,
    LimitReached,
    RecordRefused,
    SkippedAction,
} from '@tinycld/core/server/internal/automation/action-params'
import { ownValue } from '@tinycld/core/server/internal/automation/checks'
import {
    canRun,
    type Entry,
    findAction,
    findTrigger,
} from '@tinycld/core/server/internal/automation/entries'
import { isReadTooLarge, kindOfError } from '@tinycld/core/server/internal/automation/error-kind'
import { storedRow } from '@tinycld/core/server/internal/automation/evaluate-rule'
import { fieldValues } from '@tinycld/core/server/internal/automation/field-values'
import { markedTransaction, RecordInUse } from '@tinycld/core/server/internal/automation/marked-tx'
import type { EngineServer } from '@tinycld/core/server/internal/automation/on-changes'
import type { Actor } from '@tinycld/core/server/internal/automation/owner'
import { readAsOwner } from '@tinycld/core/server/internal/automation/owner-reads'
import type {
    ActionContext,
    Row,
    TriggerFile,
} from '@tinycld/core/server/internal/automation/parts'
import {
    RECORD_EXISTS,
    runRecordAction,
} from '@tinycld/core/server/internal/automation/record-action'
import {
    type ActionResult,
    cutFieldsOf,
    type PlannedField,
} from '@tinycld/core/server/internal/automation/runs'
import { secretOfAction, withoutText } from '@tinycld/core/server/internal/automation/stored-secret'
import type { RuleActionItem } from '@tinycld/core/shared/internal/lib/automation/api'
import type { z } from '@tinycld/core/shared/internal/lib/zod-config'

/** One action of a run, with all that it needs. Its values are those that the owner of the rule may see. */
export interface PlannedStep {
    runId: string
    /** The place of the action in the rule. */
    index: number
    /** The params are as stored, with no value filled in. In place of a secret there is a mark. */
    action: RuleActionItem
    rule: { id: string; name: string; scope: 'personal' | 'org' }
    owner: Actor
    trigger: { ref: string; collection: string | null }
    record: Row | null
    /** The values for the placeholders. Null for a run with no record. */
    fields: readonly PlannedField[] | null
    /** As in the plan: how much memory the row of now takes, before the step reads it. */
    rowSize: number
    depth: number
    /** The database of core with full authority, for the secret of the action. No action gets it. */
    db: Db
    server: EngineServer
    /**
     * Whether the step has no result yet. An action that writes in a transaction asks it first, in this transaction.
     * `tx` can be of each package: core is a peer of all of them, so they reach its collections.
     */
    isOpen(tx: Tx): Promise<boolean>
    /**
     * Writes the result and starts the next step. An action that writes in a transaction calls it at the end of this
     * transaction, so that there is no write with no result. The engine calls it for each other action. A second call
     * does nothing.
     */
    finish(tx: Tx, result: ActionResult): Promise<void>
}

export interface SendGiven extends Pick<ActionContext, 'params' | 'signal'> {
    values: ReturnType<typeof fieldValues>
}

/**
 * An action of core that sends a message. It gets the step, which has full authority, so that it can count its sends and
 * send one time at most. An action of a package gets an `ActionContext`.
 */
export interface CoreSend {
    run(step: PlannedStep, given: SendGiven): Promise<void>
    /** What the history shows when the action comes to its time limit. */
    tooLate: string
    /** By param: the check of its text when a person saves the rule. The text still has its placeholders. */
    checks?: Readonly<Record<string, z.ZodType<string>>>
    /** By param: what makes a value safe before it takes the place of its placeholder. */
    escapes?: Escapes
}

// A job has 10 s, and the result must still be written
const ACTION_LIMIT_MS = 8_000

/** Its message is for the history. */
class ActionTimeLimit extends Error {}

const MESSAGES: Readonly<Record<string, string>> = {
    rule_denied: 'The author of this rule may not do this.',
    not_found: 'The record does not exist, or the author of this rule may not see it.',
    invalid_row: 'The record does not accept these values.',
    conflict: RECORD_EXISTS,
    result_too_large: 'This action needs more data than the server can read at one time.',
}

const DENIED_VALUE = 'The author of this rule may not do this with these values.'
/** For a record action, `record-action.ts` knows more: which field the server refused, and if a value is in it. */
const REFUSALS_OF_NATIVE = new Set(['rejected', 'invalid_row', 'conflict'])

/**
 * Whether the database refused a write, and a value of the record in a param can be the cause. A visitor of a public form
 * chooses such a value, and must not turn the rule off. The error does not say if the rights of the author are the cause:
 * then the rule stays on, and each run shows the error.
 */
function isRefusalOfValue(error: unknown, { action, fields }: PlannedStep, isNative: boolean) {
    if (!(error instanceof Error && 'code' in error)) return false
    const code = String(error.code)
    if (code !== 'rule_denied' && !(isNative && REFUSALS_OF_NATIVE.has(code))) return false
    return Object.values(action.params).some(param => hasValue(param, fields))
}

/** What the history shows. The log gets only the kind of an error: its text can have a value of the record. */
function messageOf(error: unknown, secret: string | null): string | undefined {
    if (!(error instanceof Error)) return undefined
    if (error instanceof RecordRefused) {
        return 'This action cannot use the record that the rule names.'
    }
    if (error instanceof ActionTimeLimit || error instanceof RecordInUse) return error.message
    const code = 'code' in error ? error.code : undefined
    const known = typeof code === 'string' ? ownValue(MESSAGES, code) : undefined
    if (known !== undefined) return known
    const isOfAction = code === 'rejected' || (code === undefined && error.name === 'Error')
    if (!isOfAction) return undefined
    // Before the cut of `boundedResult`, which could leave a part of the secret
    const [line = ''] = withoutText(error.message, secret).split('\n')
    return line
}

/**
 * The trigger record as it is now, for a function of the package of `entry`. For a personal rule it is as the owner sees
 * it: else a member could send a file, or a name from a field, that the read rules hide from this member.
 */
export const currentRecord = (step: PlannedStep, entry: Entry): Promise<Row | null> =>
    readAsOwner(step, owner => recordFor(step, entry, owner))

async function recordFor(
    { trigger: { collection }, record, rule }: PlannedStep,
    entry: Entry,
    owner: Actor
): Promise<Row | null> {
    if (record === null || collection === null) return null
    try {
        return rule.scope === 'personal'
            ? await entry.parts.server.db.as(owner).get(collection as Address, record.id)
            : await storedRow(entry, collection, record.id)
    } catch (error) {
        // Another person can choose the size of the record, so it is no failure of the rule
        if (!isReadTooLarge(error)) throw error
        throw new AnswerToValue('The record is too large for this action.')
    }
}

/** Whether `currentRecord` gives a record. It does not read the record, whose texts can fill the memory of the step. */
export async function hasCurrentRecord(step: PlannedStep, { parts }: Entry): Promise<boolean> {
    const { trigger, record, rule } = step
    const { collection } = trigger
    if (record === null || collection === null) return false
    const { db } = parts.server
    const found = await readAsOwner(step, owner => {
        const reader = rule.scope === 'personal' ? db.as(owner) : db
        return reader.aggregate(collection as Address, {
            where: { id: { _eq: record.id } },
            groupBy: ['id'],
            measures: [{ fn: 'count', as: 'records' }],
        })
    })
    return found.length > 0
}

/** The files of the record, for a rule that may see the record now. */
async function filesOf(step: PlannedStep): Promise<TriggerFile[]> {
    const { trigger, rule } = step
    const found = findTrigger(trigger.ref)
    if (found === undefined || trigger.collection === null) return []
    const { entry } = found
    const give =
        entry.triggerParts.get(found.trigger.id)?.files ??
        ownValue(entry.parts.files, trigger.collection)
    if (give === undefined) return []
    return readAsOwner(step, async owner => {
        const row = await recordFor(step, entry, owner)
        const ownerId = rule.scope === 'personal' ? owner.id : null
        return row === null ? [] : await give(row, { db: entry.parts.server.db, ownerId })
    })
}

const SECOND_WRITE =
    'This action called `write` more than one time. Only the first call can write, so records can be unchanged.'

/** What an action gets, for one attempt of its step. Nothing in it has full authority. */
export function makeActionContext(
    step: PlannedStep,
    { parts }: Entry,
    { params, values, signal }: SendGiven
): ActionContext {
    const { rule, owner, trigger, record, depth, server } = step
    let hasWritten = false
    return {
        rule,
        owner,
        trigger,
        params,
        record,
        cutFields: cutFieldsOf(step.fields),
        db: {
            get: (collection, id) =>
                readAsOwner(step, actor => parts.server.db.as(actor).get(collection, id)),
            find: (collection, query) =>
                readAsOwner(step, actor => parts.server.db.as(actor).find(collection, query)),
        },
        signal,
        async write(run) {
            // After the limit, the run has its result, which says that the action did not end
            signal.throwIfAborted()
            // Before the first `await`, so that two calls at the same time are two. A job that runs again gets the
            // stored answer of the write: a loop "one write for each record that is left" would lose records with no
            // error
            if (hasWritten) throw new Error(SECOND_WRITE)
            hasWritten = true
            const mark = { ruleId: rule.id, depth }
            const key = 'action-write-of-step'
            const { scope } = rule
            const triggerRef = step.trigger.ref
            const write = { db: parts.server.db, owner, scope, triggerRef, mark, key, server }
            return markedTransaction(write, async marked => {
                const answer = await run(marked)
                signal.throwIfAborted()
                return answer
            })
        },
        files: () => filesOf(step),
        row: () => values.row(),
        skip(reason) {
            throw new SkippedAction(reason)
        },
    }
}

async function perform(
    step: PlannedStep,
    found: FoundAction,
    secret: string | null,
    signal: AbortSignal
) {
    const { entry, action } = found
    const triggerRef = step.trigger.ref
    const values = fieldValues(step, async () => {
        const trigger = findTrigger(triggerRef)
        if (trigger === undefined) return null
        try {
            return await currentRecord(step, trigger.entry)
        } catch (error) {
            // The record grew since the event. The action then gets the starts of the long texts
            if (error instanceof AnswerToValue) return null
            throw error
        }
    })
    const send = ownValue(entry.sends, action.id)
    const params = await filledParams(found, step.action.params, {
        triggerRef,
        values,
        secret,
        escapes: send?.escapes,
    })
    const ctx = makeActionContext(step, entry, { params, values, signal })
    await checkRecords(found, ctx)
    if (action.kind === 'record-op') {
        await runRecordAction(found, action, { step, params, signal })
    } else {
        // Reading the params can take all the time, and then the run has its result
        signal.throwIfAborted()
        if (send) await send.run(step, { params, values, signal })
        else await ownValue(entry.parts.actions, action.id)?.run?.(ctx)
    }
}

/**
 * Runs the action and gives its result. It throws only for a record action that the server could not write, such as for
 * a full disk: nothing is written then, so the job can run again.
 */
export async function runAction(step: PlannedStep): Promise<ActionResult> {
    const { ref } = step.action
    const found = findAction(ref)
    if (found === undefined) {
        return { ref, status: 'error', message: 'This action is not available.' }
    }
    const { entry, action } = found
    const isNative = action.kind === 'native'
    if (isNative && !canRun(entry, action.id)) {
        return { ref, status: 'error', message: 'This server cannot run this action.' }
    }
    const limit = new AbortController()
    const { signal } = limit
    const tooLate = ownValue(entry.sends, action.id)?.tooLate ?? 'The action took too long.'
    const timer = setTimeout(() => limit.abort(new ActionTimeLimit(tooLate)), ACTION_LIMIT_MS)
    // An action can ignore the signal, and the run must still get its result
    const end = new Promise<never>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
    let secret: string | null = null
    const work = async () => {
        secret = await secretOfAction(step)
        await perform(step, found, secret, signal)
    }
    try {
        await Promise.race([work(), end])
        return { ref, status: 'ok' }
    } catch (error) {
        const isRefusal = isRefusalOfValue(error, step, isNative)
        const isDenied = isRefusal && kindOfError(error).code === 'rule_denied'
        const message = isDenied ? DENIED_VALUE : messageOf(error, secret)
        // Not by the value: a package can throw `undefined`
        const hasCause = error instanceof RecordRefused && 'cause' in error
        const defect = hasCause ? error.cause : error
        if (message === undefined || hasCause) {
            step.server.log.error('automation.action', 'an action failed', {
                ruleId: step.rule.id,
                action: ref,
                ...kindOfError(defect),
            })
        }
        // Not the error itself: the server writes it to the log, and it can have the secret
        if (message === undefined && !isNative) throw new Error(`${ref} could not write`)
        return {
            ref,
            status: error instanceof SkippedAction ? 'skipped' : 'error',
            message: message ?? 'The action failed.',
            ...(error instanceof LimitReached && { limitReached: true as const }),
            ...((isRefusal || error instanceof AnswerToValue) && { ofValue: true as const }),
        }
    } finally {
        clearTimeout(timer)
    }
}
