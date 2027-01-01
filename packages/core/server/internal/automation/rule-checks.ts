// Whether the trigger, the conditions and the actions of a rule agree with what the packages define. A refusal has the
// dotted path of the value in the rule, and never the value: it can be a secret.

import { reject } from 'ferrobase:server'
import {
    exposedFields,
    ownValue,
    readableFieldOf,
    targetOf,
} from '@tinycld/core/server/internal/automation/checks'
import {
    findAction,
    findTrigger,
    isOrgOnly,
} from '@tinycld/core/server/internal/automation/entries'
import type { SchemaShape } from '@tinycld/core/server/internal/automation/parts'
import {
    type ConditionsAst,
    type RuleActionItem,
    TRIGGER_ORG_ONLY,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { parseCron } from '@tinycld/core/shared/internal/lib/automation/cron'
import { dateOf, numberOf } from '@tinycld/core/shared/internal/lib/automation/evaluate'
import { OPERATORS_BY_TYPE } from '@tinycld/core/shared/internal/lib/automation/helpers'
import { hasPlaceholder } from '@tinycld/core/shared/internal/lib/automation/template'
import type { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type {
    ActionDef,
    ConditionOp,
    FieldType,
    ParamDef,
    TriggerConfig,
    TriggerDef,
} from '@tinycld/core/shared/lib/automation/types'

// With an empty text, these would match each record: each text contains it, and no record has it as a value.
// `is_empty` is the test for an empty field.
const NEEDS_TEXT: ReadonlySet<ConditionOp> = new Set([
    'contains',
    'not_contains',
    'starts_with',
    'is',
    'is_not',
])

const refusal = (reason: string, message: string, field: string) =>
    reject(reason, message, { field })

/** The value in the form of its schema. */
export function parsed<T>(schema: z.ZodType<T>, value: unknown, at: string): T {
    const result = schema.safeParse(value)
    if (result.success) return result.data
    const [issue] = result.error.issues
    const path = [at, ...(issue?.path ?? [])].join('.')
    // A person can reach a limit in the builder, so its text says what to change. The other issues are for a developer.
    if (issue?.code === 'too_big') throw refusal('too_large', issue.message, path)
    throw refusal('invalid_shape', 'A value of the rule is not correct.', path)
}

export const unknownTrigger = () =>
    refusal('unknown_trigger', 'This trigger is not available.', 'trigger_ref')

/** For a call that needs a record, on a trigger that has none. */
export const noRecord = () => reject('no_record', 'This rule does not run for a record.')

export function knownTrigger(ref: string) {
    const found = findTrigger(ref)
    if (found) return found
    throw unknownTrigger()
}

export function checkTrigger(ref: string, { cron = '' }: TriggerConfig): void {
    const { trigger } = knownTrigger(ref)
    if ('synthetic' in trigger && trigger.synthetic === 'schedule' && parseCron(cron) === null) {
        throw refusal('invalid_cron', 'This schedule is not correct.', 'trigger_config.cron')
    }
}

/** Refuses a personal rule that would look active and never run. A trigger that is not installed has its own check. */
export function checkOwners(ref: string): void {
    const found = findTrigger(ref)
    if (found && isOrgOnly(found.entry, found.trigger)) {
        throw refusal('trigger_org_only', TRIGGER_ORG_ONLY, 'trigger_ref')
    }
}

/** The fields of a trigger that have a type, and whether it can have more, such as the answers of a form. */
function fieldsOf({ entry, trigger }: ReturnType<typeof knownTrigger>) {
    const types = new Map<string, FieldType>()
    if ('synthetic' in trigger) return { types, hasDynamic: false }
    for (const { key, shape } of exposedFields(entry.parts.schema, trigger)) {
        types.set(key, shape.type)
    }
    for (const { key, type } of extraFieldsOf(trigger)) types.set(`fields.${key}`, type)
    // A trigger that waits for its parts can get a `fields` function
    const hasDynamic =
        entry.triggerParts.get(trigger.id)?.fields !== undefined || entry.waiting.has(trigger.id)
    return { types, hasDynamic }
}

const extraFieldsOf = (trigger: TriggerDef) =>
    'extraFields' in trigger ? (trigger.extraFields ?? []) : []

export function checkConditions(ref: string, { groups }: ConditionsAst): void {
    if (groups.length === 0) return
    const { types, hasDynamic } = fieldsOf(knownTrigger(ref))
    for (const [group, { conditions }] of groups.entries()) {
        for (const [index, { field, op, value }] of conditions.entries()) {
            const at = `conditions.groups.${group}.conditions.${index}`
            const type = types.get(field)
            if (type === undefined && !(hasDynamic && field.startsWith('fields.'))) {
                throw refusal('unknown_field', 'The trigger has no such field.', `${at}.field`)
            }
            if (type !== undefined && !OPERATORS_BY_TYPE[type].includes(op)) {
                throw refusal('invalid_operator', 'This field has no such test.', `${at}.op`)
            }
            if (NEEDS_TEXT.has(op) && value === '') {
                throw refusal('value_required', 'Enter a value.', `${at}.value`)
            }
        }
    }
}

/** The type of a param, and the options of a `select`. A param of a field has those of the field. */
function typeOfParam(schema: SchemaShape, action: ActionDef, param: ParamDef) {
    if (!('field' in param)) return { type: param.type, options: param.options }
    // Only a record action has such a param, and the checks of the load found its field
    const shape =
        action.kind === 'record-op'
            ? readableFieldOf(schema, action.collection, param.field)
            : undefined
    return { type: shape?.type, options: shape?.type === 'select' ? shape.options : undefined }
}

/** Whether a run can use the text or value as the type. */
function isOfType(
    { type, options }: ReturnType<typeof typeOfParam>,
    value: string | number | boolean
) {
    switch (type) {
        case 'select':
            return options?.includes(String(value)) ?? true
        case 'number':
            return numberOf(value) !== null
        case 'boolean':
            return typeof value === 'boolean' || value === 'true' || value === 'false'
        case 'date':
            return dateOf(value) !== null
        default:
            return true
    }
}

interface Declared {
    byKey: ReadonlyMap<string, ParamDef>
    required: readonly string[]
}

const declaredParams = new WeakMap<ActionDef, Declared>()

/** The params of an action by key. A rule can have the same action 100 times, and the hook of a save has little time. */
function declaredOf(schema: SchemaShape, action: ActionDef): Declared {
    const known = declaredParams.get(action)
    if (known) return known
    const params: readonly ParamDef[] = action.params ?? []
    const isRequired = (param: ParamDef) =>
        ('required' in param && param.required === true) ||
        targetOf(schema, action, param) !== undefined
    const declared = {
        byKey: new Map(params.map(param => [param.key, param])),
        required: params.filter(isRequired).map(param => param.key),
    }
    declaredParams.set(action, declared)
    return declared
}

/** `stored` is the action with the same `uid` in the stored rule. */
export function checkAction(
    { ref, params }: RuleActionItem,
    stored: RuleActionItem | undefined,
    at: string
): void {
    const found = findAction(ref)
    if (!found) throw refusal('unknown_action', 'This action is not available.', `${at}.ref`)
    const { entry, action } = found
    const { byKey, required } = declaredOf(entry.parts.schema, action)
    // A param that an update of a package removed stays: the builder cannot show it, so it must not stop an edit.
    // Only with its stored value: another one has no check, and could be a secret that would stay in the rule.
    const kept = stored?.ref === ref ? stored.params : {}
    const keys = Object.keys(params)
    const unknown = keys.find(
        key => !byKey.has(key) && ownValue(kept, key) !== ownValue(params, key)
    )
    if (unknown !== undefined) {
        throw refusal('unknown_param', 'The action has no such value.', `${at}.params.${unknown}`)
    }
    for (const key of required) {
        if (String(ownValue(params, key) ?? '').trim() === '') {
            throw refusal('param_required', 'Enter a value.', `${at}.params.${key}`)
        }
    }
    for (const key of keys) {
        const value = params[key]
        if (value === undefined || value === '') continue
        const param = byKey.get(key)
        if (param === undefined) continue
        const field = `${at}.params.${key}`
        const check = ownValue(ownValue(entry.sends, action.id)?.checks, param.key)
        const checked = check?.safeParse(String(value))
        if (checked?.success === false) {
            const [issue] = checked.error.issues
            throw refusal(`invalid_${param.key}`, issue?.message ?? 'Correct this value.', field)
        }
        // The value of a placeholder is known only at a run
        if (typeof value === 'string' && hasPlaceholder(value)) continue
        if (!isOfType(typeOfParam(entry.parts.schema, action, param), value)) {
            throw refusal('invalid_value', 'This value is not correct.', field)
        }
    }
}
