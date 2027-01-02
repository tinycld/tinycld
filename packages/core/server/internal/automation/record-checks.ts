// The records that a rule names, at the save: the person who saves reads each one, and it agrees with `relationMatch`.
// A run asks again (`action-params.ts`), and also asks `mayUseRecord` of the package, which cannot run in a hook.

import { type Address, type BeforeCommitContext, reject, type UserDb } from 'ferrobase:server'
import { exposedFields, ownValue, targetOf } from '@tinycld/core/server/internal/automation/checks'
import { type Entry, provideRecordChecks } from '@tinycld/core/server/internal/automation/entries'
import type { Row } from '@tinycld/core/server/internal/automation/parts'
import type {
    ConditionsAst,
    RuleActionItem,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { parseRefSafe } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { RecordTriggerDef, RelationMatch } from '@tinycld/core/shared/lib/automation/types'

/** One record that a changed part of a rule names. */
interface Named {
    target: string
    id: string
    match: RelationMatch
    /** The place of the id in the rule. */
    field: string
}

type Rule = NonNullable<BeforeCommitContext<'core/rules'>['changes'][number]['record']>

// A filter takes at most 100 values
const AT_ONCE = 100

const actionsOf = (rule: Rule | null) =>
    (Array.isArray(rule?.actions) ? rule.actions : []) as RuleActionItem[]

const groupsOf = (rule: Rule | null) =>
    (rule?.conditions as ConditionsAst | null | undefined)?.groups ?? []

/** The records that the params of the actions of this package name, where the value is another one than before. */
function namedInActions({ pkg, definitions, parts }: Entry, rule: Rule, old: Rule | null) {
    const stored = new Map(actionsOf(old).map(action => [action.uid, action]))
    return actionsOf(rule).flatMap(({ uid, ref, params }, index) => {
        const { pkg: of, id } = parseRefSafe(ref)
        const action = of === pkg ? definitions.actions?.find(found => found.id === id) : undefined
        if (action === undefined) return []
        const before = stored.get(uid)
        const kept = before?.ref === ref ? before.params : {}
        return (action.params ?? []).flatMap((param): Named[] => {
            const target = targetOf(parts.schema, action, param)
            const value = String(ownValue(params, param.key) ?? '')
            if (target === undefined || value === '') return []
            if (value === String(ownValue(kept, param.key) ?? '')) return []
            const match = ('relationMatch' in param && param.relationMatch) || {}
            return [{ target, id: value, match, field: `actions.${index}.params.${param.key}` }]
        })
    })
}

/** The same for the conditions on a relation of a trigger of this package. */
function namedInConditions({ pkg, definitions, parts }: Entry, rule: Rule, old: Rule | null) {
    const { pkg: of, id } = parseRefSafe(rule.trigger_ref)
    const trigger =
        of === pkg
            ? definitions.triggers?.find(
                  (found): found is RecordTriggerDef => found.id === id && !('synthetic' in found)
              )
            : undefined
    if (trigger === undefined) return []
    const relations = new Map(
        exposedFields(parts.schema, trigger).flatMap(({ key, shape, relationMatch = {} }) =>
            shape.type === 'relation' ? [[key, { target: shape.target, match: relationMatch }]] : []
        )
    )
    const conditionsOf = (given: Rule | null) =>
        groupsOf(given).flatMap(({ conditions }) => conditions)
    const pairOf = ({ field, value }: { field: string; value?: unknown }) => `${field}\n${value}`
    // Another trigger has other fields, so no value is a kept one
    const kept = new Set(
        old?.trigger_ref === rule.trigger_ref ? conditionsOf(old).map(pairOf) : []
    )
    return groupsOf(rule).flatMap(({ conditions }, group) =>
        conditions.flatMap((condition, index): Named[] => {
            const relation = relations.get(condition.field)
            const value = String(condition.value ?? '')
            if (relation === undefined || value === '' || kept.has(pairOf(condition))) return []
            const field = `conditions.groups.${group}.conditions.${index}.value`
            return [{ ...relation, id: value, field }]
        })
    )
}

/** The named records of one collection that the person reads, by id, with the fields of each match. */
async function readable(db: UserDb, target: string, named: readonly Named[]) {
    const ids = [...new Set(named.map(({ id }) => id))]
    const fields = [...new Set(named.flatMap(({ match }) => Object.keys(match)))]
    const found = new Map<string, Row>()
    for (let at = 0; at < ids.length; at += AT_ONCE) {
        const part = ids.slice(at, at + AT_ONCE)
        const rows: Row[] = await db.find(target as Address, {
            where: { id: { _in: part } },
            fields: (fields.length > 0 ? fields : ['id']) as never,
            limit: part.length,
        })
        for (const row of rows) found.set(row.id, row)
    }
    return found
}

function agrees(row: Row | undefined, match: RelationMatch) {
    if (row === undefined) return false
    return Object.entries(match).every(([key, want]) => String(row[key] ?? '') === String(want))
}

/**
 * Refuses a rule that a person saves with a record that this person cannot use. Only for what changed, so a rule with a
 * record that is gone can still be renamed or turned off. One text for each reason: another one would tell that a record
 * exists. A write of server code with no user is not checked, and its run is.
 */
async function checkRecordsOfSave(
    entry: Entry,
    { changes, user, db }: BeforeCommitContext<'core/rules'>
) {
    if (user === null) return
    const named = changes.flatMap(({ record, old }) =>
        record === null
            ? []
            : [...namedInActions(entry, record, old), ...namedInConditions(entry, record, old)]
    )
    // Who changes what a rule does is its owner after the save, so the rules of this person count
    const asUser = db.as(user)
    for (const target of new Set(named.map(found => found.target))) {
        const ofTarget = named.filter(found => found.target === target)
        const rows = await readable(asUser, target, ofTarget)
        const refused = ofTarget.find(({ id, match }) => !agrees(rows.get(id), match))
        if (refused !== undefined) {
            const { field } = refused
            throw reject('record_unavailable', 'This record is not available.', { field })
        }
    }
}

/** Whether a rule can name a record with a trigger or an action of the entry. */
function namesRecords({ definitions, parts }: Entry) {
    const { triggers = [], actions = [] } = definitions
    const inParams = actions.some(action =>
        (action.params ?? []).some(param => targetOf(parts.schema, action, param) !== undefined)
    )
    const inFields = triggers.some(
        trigger =>
            !('synthetic' in trigger) &&
            exposedFields(parts.schema, trigger).some(({ shape }) => shape.type === 'relation')
    )
    return inParams || inFields
}

// With the hooks of the package, because core cannot read the collections of a package
provideRecordChecks(entry => {
    if (!namesRecords(entry)) return
    entry.parts.server.hooks.beforeCommit('core/rules', context =>
        checkRecordsOfSave(entry, context)
    )
})
