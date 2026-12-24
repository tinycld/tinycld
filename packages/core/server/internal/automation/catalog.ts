import {
    exposedFields,
    fieldOf,
    NAME_FIELDS,
    type NamedField,
    ownerFieldOf,
    readableFieldOf,
    targetOf,
} from '@tinycld/core/server/internal/automation/checks'
import { CORE_SHAPE } from '@tinycld/core/server/internal/automation/core-shape'
import { allEntries, canRun, type Entry } from '@tinycld/core/server/internal/automation/entries'
import type { SchemaShape } from '@tinycld/core/server/internal/automation/parts'
import type {
    CatalogAction,
    CatalogField,
    CatalogParam,
    CatalogResponse,
    CatalogTrigger,
} from '@tinycld/core/shared/internal/lib/automation/api'
import { humanizeFieldKey, qualifyRef } from '@tinycld/core/shared/internal/lib/automation/helpers'
import type { ActionDef, ParamDef, TriggerDef } from '@tinycld/core/shared/lib/automation/types'

/** What a picker of the collection shows: a text that each reader of the record sees. */
function targetValues(schema: SchemaShape, address: string) {
    const displayField = NAME_FIELDS.find(name => {
        const shape = fieldOf(schema, address, name)
        return shape?.type === 'text' && !shape.hasReadRule
    })
    return { relationTarget: address, displayField: displayField ?? 'id' }
}

/**
 * The roles that the maker of a rule picks from. `auth.roles()` of `ferrobase:server` replaces the body when the pin
 * has it. Until then it is the list of the build, from the shape of core.
 */
function userRoles(): readonly string[] {
    const role = CORE_SHAPE.users?.fields.role
    if (role?.type !== 'select') throw new Error('the shape of core has no roles')
    return role.options
}

function catalogField(schema: SchemaShape, collection: string, field: NamedField): CatalogField {
    const { key, label, shape } = field
    const isRole = collection === 'users' && key === 'role'
    return {
        key,
        label: label ?? humanizeFieldKey(key),
        type: shape.type,
        ...(shape.type === 'select' && { options: [...(isRole ? userRoles() : shape.options)] }),
        ...(shape.type === 'relation' && targetValues(schema, shape.target)),
    }
}

function catalogTrigger(entry: Entry, trigger: TriggerDef): CatalogTrigger {
    const { pkg, parts, triggerParts } = entry
    const shared = { ref: qualifyRef(pkg, trigger.id), pkg, label: trigger.label }
    if ('synthetic' in trigger) return { ...shared, synthetic: trigger.synthetic, fields: [] }
    const given = triggerParts.get(trigger.id)
    const extra = (trigger.extraFields ?? [])
        .filter(({ key }) => given?.offersField?.(key) ?? true)
        .map(({ key, label, type }) => ({ key: `fields.${key}`, label, type }))
    const fields = exposedFields(parts.schema, trigger).map(field =>
        catalogField(parts.schema, trigger.collection, field)
    )
    const hasOwners = given?.owners !== undefined || ownerFieldOf(parts.schema, trigger)
    return {
        ...shared,
        collection: trigger.collection,
        ...(!hasOwners && { orgOnly: true }),
        fields: [...fields, ...extra],
    }
}

/** The type of a param. The checks of the load found its field and its target. */
function paramField(schema: SchemaShape, action: ActionDef, param: ParamDef, label: string) {
    if ('field' in param) {
        const collection = action.kind === 'record-op' ? action.collection : ''
        const shape = readableFieldOf(schema, collection, param.field)
        if (shape === undefined) {
            throw new Error(`action '${action.id}': no rule can use the field '${param.field}'`)
        }
        return catalogField(schema, collection, { key: param.field, shape })
    }
    const { key, type, options, relationMatch, relationCreate } = param
    const target = targetOf(schema, action, param)
    return {
        key,
        label,
        type,
        ...(options && { options }),
        ...(target !== undefined && targetValues(schema, target)),
        ...(relationMatch && { relationMatch }),
        ...(relationCreate && { relationCreate }),
    }
}

function catalogParam(schema: SchemaShape, action: ActionDef, param: ParamDef): CatalogParam {
    const label = param.label ?? humanizeFieldKey(param.key)
    const field = paramField(schema, action, param, label)
    const isRequired = 'required' in param && param.required === true
    const isSecret = 'secret' in param && param.secret === true
    return {
        key: param.key,
        label,
        field,
        // A key can contain `{{`, and it must stay as it is
        template: field.type === 'text' && !isSecret,
        required: isRequired || field.type === 'relation',
        ...(isSecret && { secret: true }),
    }
}

function catalogAction(entry: Entry, action: ActionDef): CatalogAction {
    const { pkg, parts } = entry
    const params = (action.params ?? []).map(param => catalogParam(parts.schema, action, param))
    const shared = { ref: qualifyRef(pkg, action.id), pkg, label: action.label, params }
    if (action.kind === 'native') {
        return { ...shared, kind: action.kind, available: canRun(entry, action.id) }
    }
    return {
        ...shared,
        kind: action.kind,
        collection: action.collection,
        opType: action.op.type,
        ...(action.op.type !== 'create' && { opTarget: action.op.target }),
        available: true,
    }
}

const byRef = (a: { ref: string }, b: { ref: string }) => (a.ref < b.ref ? -1 : 1)

/** Each trigger and action that a rule can use, with what the rule builder needs to know of its fields. */
export function catalog(): CatalogResponse {
    const entries = allEntries()
    const triggers = entries.flatMap(entry =>
        (entry.definitions.triggers ?? [])
            .filter(({ id }) => !entry.waiting.has(id) || entry.triggerParts.has(id))
            .map(trigger => catalogTrigger(entry, trigger))
    )
    const actions = entries.flatMap(entry =>
        (entry.definitions.actions ?? []).map(action => catalogAction(entry, action))
    )
    return { triggers: triggers.sort(byRef), actions: actions.sort(byRef) }
}
