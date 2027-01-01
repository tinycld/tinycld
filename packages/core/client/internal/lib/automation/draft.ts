// The rule as the builder has it, and the change to and from the row. Pure functions.

import { type FerrobaseRow, newId } from '@ferrobase/client'
import type { DraftConditions } from '@tinycld/core/client/internal/lib/automation/condition-helpers'
import type schema from '@tinycld/core/schema'
import {
    type ConditionsAst,
    type RuleActionItem,
    SAVED_SECRET,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { NO_VALUE_OPS } from '@tinycld/core/shared/internal/lib/automation/helpers'
import {
    conditionsAstSchema,
    triggerConfigSchema,
} from '@tinycld/core/shared/internal/lib/automation/schemas'
import type { ConditionOp, TriggerConfig } from '@tinycld/core/shared/lib/automation/types'

export type Rule = FerrobaseRow<typeof schema.rules>
export type RuleScope = Rule['scope']

export interface RuleDraft {
    name: string
    scope: RuleScope
    /** The ref, or an empty text before the choice. */
    trigger: string
    triggerConfig: TriggerConfig
    conditions: DraftConditions
    actions: RuleActionItem[]
    stopProcessing: boolean
}

/** What a new rule starts with, such as the web form that it is for. */
export interface BuilderPreset {
    trigger: string
    triggerConfig: TriggerConfig
    name?: string
}

export const emptyDraft = (scope: RuleScope, preset?: BuilderPreset): RuleDraft => ({
    name: preset?.name ?? '',
    scope,
    trigger: preset?.trigger ?? '',
    triggerConfig: preset?.triggerConfig ?? {},
    conditions: { match: 'all', groups: [] },
    actions: [],
    stopProcessing: false,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const isParamValue = (value: unknown): value is string | number | boolean =>
    ['string', 'number', 'boolean'].includes(typeof value)

/** The actions of a stored rule. It leaves out what no version of the builder can show. */
export function actionsOf(stored: unknown): RuleActionItem[] {
    if (!Array.isArray(stored)) return []
    return stored.filter(isRecord).flatMap(({ uid, ref, params }) => {
        if (typeof ref !== 'string') return []
        const given = Object.entries(isRecord(params) ? params : {})
        const known = given.filter((entry): entry is [string, string | number | boolean] =>
            isParamValue(entry[1])
        )
        const id = typeof uid === 'string' && uid !== '' ? uid : newId()
        return [{ uid: id, ref, params: Object.fromEntries(known) }]
    })
}

function conditionsOf(stored: unknown): DraftConditions {
    // A row with none has no value
    if (stored === null || stored === undefined) return { match: 'all', groups: [] }
    const { success, data } = conditionsAstSchema.safeParse(stored)
    if (!success) return { match: 'all', groups: [], unread: stored }
    return {
        match: data.match,
        groups: data.groups.map(group => ({
            uid: newId(),
            match: group.match,
            conditions: group.conditions.map(condition => ({ uid: newId(), ...condition })),
        })),
    }
}

/** A row with values that this client does not know must still open, so that its owner can correct it. */
export const draftOfRule = (rule: Rule): RuleDraft => ({
    name: rule.name,
    scope: rule.scope,
    trigger: rule.trigger_ref,
    triggerConfig: triggerConfigSchema.safeParse(rule.trigger_config).data ?? {},
    conditions: conditionsOf(rule.conditions),
    actions: actionsOf(rule.actions),
    stopProcessing: rule.stop_processing ?? false,
})

/**
 * The conditions as the server takes them, without the ids of the draft. A key with the value `undefined` is no JSON, so
 * none is left. An `equals` with nothing typed asks for an empty field. With no group, `match` says nothing, and the
 * server always stores `all`.
 */
export function plainConditions({ match, groups }: DraftConditions): ConditionsAst {
    return {
        match: groups.length === 0 ? 'all' : match,
        groups: groups.map(group => ({
            match: group.match,
            conditions: group.conditions.map(({ field, op, value }) => {
                const plain = { field, op: op as ConditionOp }
                if (NO_VALUE_OPS.has(plain.op)) return plain
                const given = value ?? (op === 'equals' ? '' : undefined)
                return given === undefined ? plain : { ...plain, value: given }
            }),
        })),
    }
}

function plainConfig({ cron, form }: TriggerConfig): TriggerConfig {
    return { ...(cron !== undefined && { cron: cron.trim() }), ...(form !== undefined && { form }) }
}

/** The fields of the row that the builder writes. A rule that goes off while the builder is open stays off. */
export const rowOfDraft = (draft: RuleDraft) => ({
    name: draft.name.trim(),
    trigger_ref: draft.trigger,
    trigger_config: plainConfig(draft.triggerConfig),
    conditions: draft.conditions.unread ?? plainConditions(draft.conditions),
    actions: draft.actions.map(({ uid, ref, params }) => ({ uid, ref, params: { ...params } })),
    stop_processing: draft.stopProcessing,
})

/** Whether the two do the same. The ids of the conditions do not count: each load of a rule gives new ones. */
export const isSameDraft = (a: RuleDraft, b: RuleDraft): boolean =>
    a.scope === b.scope && textOf(rowOfDraft(a)) === textOf(rowOfDraft(b))

/** `now` is what the server has after a save of `sent`. The server gives a mark in place of a secret, and not its text. */
export function isResultOfSave(now: RuleDraft, sent: RuleDraft): boolean {
    const actions = sent.actions.map(action => {
        const stored = now.actions.find(({ uid }) => uid === action.uid)?.params ?? {}
        const params = Object.entries(action.params).map(([key, value]) => {
            const isSecret = stored[key] === SAVED_SECRET && value !== ''
            return [key, isSecret ? SAVED_SECRET : value] as const
        })
        return { ...action, params: Object.fromEntries(params) }
    })
    return isSameDraft(now, { ...sent, actions })
}

/** With the keys in one order: the server can give the keys of a JSON value in another order. */
export const textOf = (value: unknown): string =>
    JSON.stringify(value, (_key, item: unknown) =>
        isRecord(item) && !Array.isArray(item)
            ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
            : item
    )
