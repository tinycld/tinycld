// The changes of the conditions of a draft, and what the menus of the rule builder offer. Pure functions.

import { newId } from '@ferrobase/client'
import type {
    CatalogAction,
    CatalogField,
    CatalogResponse,
    CatalogTrigger,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import {
    NO_VALUE_OPS,
    OPERATORS_BY_TYPE,
} from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { ConditionOp } from '@tinycld/core/shared/lib/automation/types'

type Match = 'all' | 'any'

/** `uid` is only in the draft. With it, an open menu or an input stays with its row when another row goes away. */
export interface DraftCondition {
    uid: string
    field: string
    op: string
    value?: string | number | boolean
}

export interface DraftGroup {
    uid: string
    match: Match
    conditions: DraftCondition[]
}

export interface DraftConditions {
    match: Match
    groups: DraftGroup[]
    /**
     * The stored conditions when this client cannot read them. A save sends them as they are, until the user replaces them:
     * `groups` is then empty, and a rule with no conditions runs for each event.
     */
    unread?: unknown
}

export type ConditionPatch = Partial<Omit<DraftCondition, 'uid'>>

const newCondition = (): DraftCondition => ({ uid: newId(), field: '', op: '' })

/** With one empty condition: a rule with an empty group cannot be saved. */
export const newGroup = (): DraftGroup => ({
    uid: newId(),
    match: 'all',
    conditions: [newCondition()],
})

/** An empty list for a type that this client does not know. */
export const operatorsForField = ({ type }: CatalogField): readonly ConditionOp[] =>
    OPERATORS_BY_TYPE[type] ?? []

const OPERATOR_LABELS: Record<ConditionOp, string> = {
    contains: 'contains',
    not_contains: 'does not contain',
    equals: 'equals',
    starts_with: 'starts with',
    eq: '=',
    neq: '≠',
    gt: '>',
    lt: '<',
    is_true: 'is true',
    is_false: 'is false',
    before: 'is before',
    after: 'is after',
    within_last_days: 'is within the last (days)',
    is: 'is',
    is_not: 'is not',
    is_empty: 'is empty',
}

export const operatorLabel = (op: string): string => OPERATOR_LABELS[op as ConditionOp] ?? op

/** The change of a condition whose test changes. A value of another kind goes away: a number of days is no date. */
export function patchForOp({ op: before, value }: DraftCondition, op: string): ConditionPatch {
    const isDays = (id: string) => id === 'within_last_days'
    const isKept = !NO_VALUE_OPS.has(op as ConditionOp) && isDays(op) === isDays(before)
    return { op, value: isKept ? value : undefined }
}

export const addGroup = (ast: DraftConditions): DraftConditions => ({
    ...ast,
    groups: [...ast.groups, newGroup()],
})

export const removeGroup = (ast: DraftConditions, group: string): DraftConditions => ({
    ...ast,
    groups: ast.groups.filter(({ uid }) => uid !== group),
})

function changeGroup(
    ast: DraftConditions,
    group: string,
    change: (group: DraftGroup) => DraftGroup
): DraftConditions {
    return { ...ast, groups: ast.groups.map(item => (item.uid === group ? change(item) : item)) }
}

export const setGroupMatch = (ast: DraftConditions, group: string, match: Match) =>
    changeGroup(ast, group, item => ({ ...item, match }))

export const setTopMatch = (ast: DraftConditions, match: Match): DraftConditions => ({
    ...ast,
    match,
})

export const addCondition = (ast: DraftConditions, group: string) =>
    changeGroup(ast, group, item => ({
        ...item,
        conditions: [...item.conditions, newCondition()],
    }))

/** Its group goes away with the last condition. */
export function removeCondition(ast: DraftConditions, condition: string): DraftConditions {
    const groups = ast.groups.map(group => ({
        ...group,
        conditions: group.conditions.filter(({ uid }) => uid !== condition),
    }))
    return { ...ast, groups: groups.filter(({ conditions }) => conditions.length > 0) }
}

export function updateCondition(
    ast: DraftConditions,
    condition: string,
    patch: ConditionPatch
): DraftConditions {
    const change = (item: DraftCondition) => (item.uid === condition ? { ...item, ...patch } : item)
    return {
        ...ast,
        groups: ast.groups.map(group => ({ ...group, conditions: group.conditions.map(change) })),
    }
}

/**
 * The actions that a rule with this trigger can have. An action on the record of the trigger needs a record of its own
 * collection. An action that is not available stays in the list: the menu shows it disabled, with the reason.
 */
export function compatibleActions(
    catalog: CatalogResponse,
    trigger: CatalogTrigger
): CatalogAction[] {
    return catalog.actions.filter(action => isCompatible(action, trigger))
}

export function isCompatible(action: CatalogAction, trigger: CatalogTrigger): boolean {
    if (action.opTarget !== 'trigger-record') return true
    return trigger.synthetic === undefined && action.collection === trigger.collection
}

/** The groups of a menu by package: core first, then the order of the rail, then the packages with no page by name. */
export function groupByPackage<T extends { pkg: string }>(
    items: readonly T[],
    orderedNames: readonly string[]
): [string, T[]][] {
    const groups = new Map<string, T[]>()
    for (const item of items) {
        const group = groups.get(item.pkg)
        if (group) group.push(item)
        else groups.set(item.pkg, [item])
    }
    const placeOf = (name: string) => {
        if (name === CORE_PKG_SLUG) return -1
        const place = orderedNames.indexOf(name)
        return place === -1 ? orderedNames.length : place
    }
    return [...groups].sort(([a], [b]) => placeOf(a) - placeOf(b) || a.localeCompare(b))
}

export const appendPlaceholder = (value: string, key: string): string => `${value}{{${key}}}`

/**
 * The full order after a part of it changed. A panel for one package shows only some rules: they take the places that
 * they had together, and each other rule keeps its place.
 */
export function mergeReorderedSubset(all: readonly string[], reordered: readonly string[]) {
    // Another device can delete a rule during a drag
    const moved = reordered.filter(id => all.includes(id))
    const next = moved.values()
    return all.map(id => (moved.includes(id) ? (next.next().value ?? id) : id))
}
