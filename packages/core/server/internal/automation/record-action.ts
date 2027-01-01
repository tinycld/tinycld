// An action that writes one record. The record and the result of the step are one transaction: a job that runs again
// never writes a second record.

import type { Address } from 'ferrobase:server'
import {
    type FoundAction,
    hasValue,
    refusedParam,
    SkippedAction,
} from '@tinycld/core/server/internal/automation/action-params'
import { fieldOf } from '@tinycld/core/server/internal/automation/checks'
import { isConflict, markedTransaction } from '@tinycld/core/server/internal/automation/marked-tx'
import type { FieldShape } from '@tinycld/core/server/internal/automation/parts'
import type { PlannedStep } from '@tinycld/core/server/internal/automation/run-action'
import { dateOf, numberOf } from '@tinycld/core/shared/internal/lib/automation/evaluate'
import { humanizeFieldKey } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { RecordOpActionDef, SetValue } from '@tinycld/core/shared/lib/automation/types'

const NO_RECORD = 'This action needs a record, and this run has none.'
const OTHER_RECORD = 'This action is not for the records of this trigger.'
export const RECORD_EXISTS = 'There is such a record already.'

type Step = Pick<PlannedStep, 'record' | 'trigger' | 'owner' | 'action' | 'fields'>
type Params = Readonly<Record<string, string>>
type Value = string | number | boolean | null

/** The text of a param in the type of the field that gets it. An empty text is no value, but in a text field. */
function typedValue(
    shape: FieldShape | undefined,
    text: string,
    { label, isOfValue }: { label: string; isOfValue: boolean }
): Value {
    if (shape?.type === 'text') return text
    if (text === '') return null
    const checked = (value: Value, problem: string) => {
        if (value === null) throw refusedParam(isOfValue, `The value of "${label}" ${problem}.`)
        return value
    }
    switch (shape?.type) {
        case 'number':
            return checked(numberOf(text), 'is no number')
        case 'date':
            return checked(dateOf(text), 'is no date')
        case 'boolean': {
            const isBoolean = text === 'true' || text === 'false'
            return checked(isBoolean ? text === 'true' : null, 'is neither true nor false')
        }
        case 'select':
            return checked(shape.options.includes(text) ? text : null, 'is not in the list')
        default:
            return text
    }
}

function contextValue(name: 'record-id' | 'collection' | 'owner', step: Step): string {
    if (name === 'owner') return step.owner.id
    const { record, trigger } = step
    if (record === null || trigger.collection === null) throw new Error(NO_RECORD)
    return name === 'record-id' ? record.id : trigger.collection
}

/** The values that the action writes, and the fields that get a value of the trigger record. */
function valuesOf(
    { entry, action }: FoundAction,
    collection: string,
    set: Readonly<Record<string, SetValue | undefined>>,
    params: Params,
    step: Step
) {
    const values: Record<string, Value> = {}
    const ofRecord = new Set<string>()
    for (const [field, given] of Object.entries(set)) {
        if (given === undefined) continue
        if (typeof given !== 'object') values[field] = given
        else if ('context' in given) values[field] = contextValue(given.context, step)
        else {
            const param = action.params?.find(({ key }) => key === given.param)
            const label = param?.label ?? humanizeFieldKey(given.param)
            const shape = fieldOf(entry.parts.schema, collection, field)
            const isOfValue = hasValue(step.action.params[given.param], step.fields)
            if (isOfValue) ofRecord.add(field)
            values[field] = typedValue(shape, params[given.param] ?? '', { label, isOfValue })
        }
    }
    return { values, ofRecord }
}

/** A refusal of the write that names a field with a value of the record: the rule is not the cause. */
function refusalOfValue(error: unknown, ofRecord: ReadonlySet<string>) {
    if (!(error instanceof Error && 'field' in error && 'code' in error)) return error
    if (!ofRecord.has(String(error.field))) return error
    if (error.code === 'rejected') return new SkippedAction(error.message)
    if (error.code === 'invalid_row') {
        return new SkippedAction('The record does not accept these values.')
    }
    return error.code === 'conflict' ? new SkippedAction(RECORD_EXISTS) : error
}

/** The id of the record that an update or a delete is for. */
function targetId({ record, trigger }: Step, collection: string): string {
    if (record === null) throw new Error(NO_RECORD)
    if (trigger.collection !== collection) throw new Error(OTHER_RECORD)
    return record.id
}

/** A record that is there already, such as the label of a record, is what the rule wants. So it is no failure. */
async function createOnce(create: () => Promise<unknown>) {
    try {
        await create()
    } catch (error) {
        throw isConflict(error) ? new SkippedAction(RECORD_EXISTS) : error
    }
}

/** Writes the record with the rules of the owner, and the result of the step. */
export async function runRecordAction(
    found: FoundAction,
    definition: RecordOpActionDef,
    { step, params, signal }: { step: PlannedStep; params: Params; signal: AbortSignal }
): Promise<void> {
    const { op } = definition
    // The checks of the load found the collection. The types know only the collections of core.
    const collection = definition.collection as Address
    const id = op.type === 'create' ? '' : targetId(step, collection)
    const { values, ofRecord } =
        op.type === 'delete'
            ? { values: {}, ofRecord: new Set<string>() }
            : valuesOf(found, collection, op.set, params, step)
    // Without a value, a new record gets the default of the field
    const given = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null))

    const { owner, rule, depth, server } = step
    const { db } = found.entry.parts.server
    const mark = { ruleId: rule.id, depth }
    signal.throwIfAborted()
    const write = {
        db,
        owner,
        scope: rule.scope,
        triggerRef: step.trigger.ref,
        mark,
        key: 'record-write-of-step',
        server,
    }
    // Around the transaction: a hook of the package can refuse the write at the commit
    try {
        await markedTransaction(write, async (marked, tx) => {
            // Another job of this step can be before this one
            if (!(await step.isOpen(tx))) return
            if (op.type === 'create') {
                await createOnce(() => marked.create(collection, given as never))
            } else if (op.type === 'update') {
                await marked.update(collection, id, values as never)
            } else await marked.delete(collection, id)
            signal.throwIfAborted()
            await step.finish(tx, { ref: step.action.ref, status: 'ok' })
        })
    } catch (error) {
        throw refusalOfValue(error, ofRecord)
    }
}
