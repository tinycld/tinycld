import type {
    AutomationParts,
    FieldShape,
    SchemaShape,
    TriggerParts,
} from '@tinycld/core/server/internal/automation/parts'
import type { CoreSend } from '@tinycld/core/server/internal/automation/run-action'
import { CORE_PKG_SLUG } from '@tinycld/core/shared/internal/lib/automation/core-defs'
import { validateDefinitions } from '@tinycld/core/shared/internal/lib/automation/schemas'
import type {
    ActionDef,
    AutomationDefinitions,
    FieldType,
    ParamDef,
    RecordOpActionDef,
    RecordTriggerDef,
    RelationMatch,
    TriggerDef,
    TypedParamDef,
} from '@tinycld/core/shared/lib/automation/types'

type ReadableField = Extract<FieldShape, { type: FieldType }>
/** A field that a rule can use, with its key and its own label. */
export interface NamedField {
    key: string
    label?: string
    shape: ReadableField
    relationMatch?: RelationMatch
}
export interface OfCore {
    /** The ids of the triggers that no rule can use before `provideTriggerParts` gives their parts. */
    waiting: readonly string[]
    /** By action id. */
    sends?: Readonly<Record<string, CoreSend>>
}
type Given = Omit<AutomationParts, 'server'>

/** The fields that can name a record, the best one first. */
export const NAME_FIELDS: readonly string[] = [
    'name',
    'title',
    'label',
    'subject',
    'display_name',
    'email',
    'username',
]

const isReadable = (shape: FieldShape): shape is ReadableField =>
    shape.type !== 'json' && shape.type !== 'file'

/** The package that has the collection. An address with no package, such as `users`, is of core. */
export function packageOf(address: string): string {
    const end = address.indexOf('/')
    return end < 0 ? CORE_PKG_SLUG : address.slice(0, end)
}

/** Also for a name such as `constructor`, which each object has. */
export const ownValue = <T>(record: Readonly<Record<string, T>> | undefined, key: string) =>
    record !== undefined && Object.hasOwn(record, key) ? record[key] : undefined

export const fieldOf = (schema: SchemaShape, collection: string, key: string) =>
    ownValue(ownValue(schema, collection)?.fields, key)

/** The field, when a rule can use it. */
export function readableFieldOf(schema: SchemaShape, collection: string, key: string) {
    const shape = fieldOf(schema, collection, key)
    return shape !== undefined && isReadable(shape) ? shape : undefined
}

/** The fields of the record that a rule reads: the named ones, or each one that has no `read` rule. */
export function exposedFields(
    schema: SchemaShape,
    { collection, fields }: RecordTriggerDef
): NamedField[] {
    if (fields === undefined) {
        return Object.entries(ownValue(schema, collection)?.fields ?? {})
            .flatMap(([key, shape]) =>
                isReadable(shape) && !shape.hasReadRule ? [{ key, shape }] : []
            )
            .sort((a, b) => (a.key < b.key ? -1 : 1))
    }
    return fields.flatMap(field => {
        const { key, label, relationMatch } = typeof field === 'string' ? { key: field } : field
        const shape = readableFieldOf(schema, collection, key)
        return shape === undefined ? [] : [{ key, label, shape, relationMatch }]
    })
}

const OWNER_FIELDS = ['user', 'owner', 'author']

/** The field that names the owner of the record: the one of the trigger, else the first usual one. */
export function ownerFieldOf(
    schema: SchemaShape,
    { collection, ownerField }: RecordTriggerDef
): string | undefined {
    const names = ownerField === undefined ? OWNER_FIELDS : [ownerField]
    return names.find(name => {
        const shape = fieldOf(schema, collection, name)
        return shape?.type === 'relation' && shape.target === 'users'
    })
}

/** The fields that the event holds: those that a rule reads, and those that say to whom the event belongs. */
export function eventFields(
    schema: SchemaShape,
    trigger: RecordTriggerDef,
    parts: TriggerParts | undefined
): string[] {
    const keys = exposedFields(schema, trigger).map(({ key }) => key)
    const owner = ownerFieldOf(schema, trigger)
    if (owner !== undefined) keys.push(owner)
    return [...new Set([...keys, ...(parts?.ownerFields ?? [])])]
}

/** The address that a param picks a record of, or undefined for a param that is no relation. */
export function targetOf(schema: SchemaShape, action: ActionDef, param: ParamDef) {
    if (!('field' in param)) return param.relationTarget
    if (action.kind === 'native') return undefined
    const shape = fieldOf(schema, action.collection, param.field)
    return shape?.type === 'relation' ? shape.target : undefined
}

function collectionProblems(schema: SchemaShape, address: string) {
    return Object.hasOwn(schema, address) ? [] : [`the schema has no collection '${address}'`]
}

function nameProblems(schema: SchemaShape, address: string, keys: readonly string[]) {
    return keys
        .filter(key => fieldOf(schema, address, key) === undefined)
        .map(key => `'${address}' has no field '${key}'`)
}

/** The problems of fields whose values a rule reads or sets. */
function valueProblems(schema: SchemaShape, address: string, keys: readonly string[]) {
    const problems = nameProblems(schema, address, keys)
    for (const key of keys) {
        const shape = fieldOf(schema, address, key)
        if (shape !== undefined && !isReadable(shape)) {
            problems.push(`no rule can use the ${shape.type} field '${key}'`)
        }
        if (shape?.type === 'relation') problems.push(...collectionProblems(schema, shape.target))
    }
    return problems
}

/** What does not agree between a trigger and its parts, which can come later in the load than the trigger. */
export function partsProblems(
    schema: SchemaShape,
    trigger: TriggerDef,
    given: TriggerParts | undefined
): string[] {
    const problems: string[] = []
    // Without the function, the builder offers values that nothing fills
    if ('extraFields' in trigger && trigger.extraFields?.length && !given?.fields) {
        problems.push('extraFields has no fields function')
    }
    if (given?.ownerFields === undefined) return problems
    if (given.owners === undefined) problems.push('ownerFields has no owners function')
    if ('collection' in trigger) {
        problems.push(...nameProblems(schema, trigger.collection, given.ownerFields))
    }
    return problems
}

// A date is a number of milliseconds. A relation is the id of a record
const VALUE_TYPE = {
    text: 'string',
    number: 'number',
    boolean: 'boolean',
    date: 'number',
    select: 'string',
    relation: 'string',
} as const

/** The values of a `relationMatch` that no record of the target can have. The picker and the save would take none. */
function matchValueProblems(schema: SchemaShape, address: string, match: RelationMatch) {
    return Object.entries(match).flatMap(([key, value]) => {
        const shape = fieldOf(schema, address, key)
        if (shape === undefined) return [`'${address}' has no field '${key}'`]
        if (!isReadable(shape)) return [`'${key}' is a ${shape.type} field, which no match can use`]
        if (typeof value !== VALUE_TYPE[shape.type]) return [`'${key}' is a ${shape.type}`]
        if (shape.type === 'select' && !shape.options.includes(String(value))) {
            return [`'${key}' has no option '${value}'`]
        }
        return []
    })
}

function matchProblems(schema: SchemaShape, trigger: RecordTriggerDef): string[] {
    return exposedFields(schema, trigger).flatMap(({ key, shape, relationMatch }) => {
        if (relationMatch === undefined) return []
        if (shape.type !== 'relation') return [`'${key}' has relationMatch and is no relation`]
        return matchValueProblems(schema, shape.target, relationMatch)
    })
}

function triggerProblems(schema: SchemaShape, trigger: RecordTriggerDef): string[] {
    const { collection, on, watch = [], ownerField, fields } = trigger
    const missing = collectionProblems(schema, collection)
    if (missing.length > 0) return missing
    // Ferrobase refuses the delete of the row, so the trigger would never start a rule
    if (collection === 'users' && on === 'delete') {
        return ["the delete of a user keeps the row: it is an update of 'users'"]
    }
    const keys =
        fields?.map(field => (typeof field === 'string' ? field : field.key)) ??
        exposedFields(schema, trigger).map(({ key }) => key)
    const problems = [
        ...valueProblems(schema, collection, keys),
        ...nameProblems(schema, collection, watch),
        ...matchProblems(schema, trigger),
    ]
    if (ownerField === undefined) return problems
    const owner = fieldOf(schema, collection, ownerField)
    if (owner === undefined) {
        problems.push(...nameProblems(schema, collection, [ownerField]))
    } else if (owner.type !== 'relation' || owner.target !== 'users') {
        problems.push(`the owner field '${ownerField}' is no relation to users`)
    }
    return problems
}

/** The problems of a param that picks a record of a collection which it names itself. */
function pickerProblems(schema: SchemaShape, param: TypedParamDef): string[] {
    const { relationTarget, relationMatch = {}, relationCreate } = param
    if (relationTarget === undefined) return []
    const missing = collectionProblems(schema, relationTarget)
    if (missing.length > 0) return missing
    const { nameField, ownerField, values = {} } = relationCreate ?? {}
    const keys = [nameField, ownerField, ...Object.keys(values)]
    return [
        ...matchValueProblems(schema, relationTarget, relationMatch),
        ...nameProblems(
            schema,
            relationTarget,
            keys.filter(key => key !== undefined)
        ),
    ]
}

/**
 * The problems of the params that a record action writes. A text in a relation field would let a value of the trigger
 * record choose the related record, with no `mayUseRecord`. Each reader of the record could read a secret in it.
 */
function setProblems(schema: SchemaShape, action: RecordOpActionDef): string[] {
    if (action.op.type === 'delete') return []
    const problems: string[] = []
    for (const [field, value] of Object.entries(action.op.set)) {
        if (typeof value !== 'object' || !('param' in value)) continue
        const shape = fieldOf(schema, action.collection, field)
        const param = action.params?.find(({ key }) => key === value.param)
        // The checks of the names have these two
        if (shape === undefined || param === undefined) continue
        const target = targetOf(schema, action, param)
        if ('secret' in param && param.secret === true) {
            problems.push(
                `param '${param.key}' is a secret, and the field '${field}' would show it`
            )
        }
        if (!isReadable(shape)) {
            problems.push(`no rule can use the ${shape.type} field '${field}'`)
        } else if (shape.type === 'relation') {
            if (target === shape.target) continue
            problems.push(
                `param '${param.key}' is no relation to ${shape.target}, as the field '${field}' is`
            )
        } else if (target !== undefined) {
            problems.push(`param '${param.key}' is a relation, and the field '${field}' is none`)
        }
    }
    return problems
}

function actionProblems({ schema, actions }: Given, action: ActionDef, mayWaitForRun: boolean) {
    const given = ownValue(actions, action.id)
    const { params = [] } = action
    const problems: string[] = []
    if (action.kind === 'record-op') {
        const missing = collectionProblems(schema, action.collection)
        if (missing.length > 0) return missing
        const set = action.op.type === 'delete' ? {} : action.op.set
        problems.push(
            ...nameProblems(schema, action.collection, Object.keys(set)),
            ...setProblems(schema, action)
        )
        if (given?.run !== undefined) problems.push('has a run, and a record action has none')
    } else if (given?.run === undefined && !mayWaitForRun) {
        problems.push('has no run')
    }
    const relations = new Set<string>()
    for (const param of params) {
        if (!('field' in param)) problems.push(...pickerProblems(schema, param))
        else if (action.kind === 'record-op') {
            problems.push(...valueProblems(schema, action.collection, [param.field]))
        }
        if (targetOf(schema, action, param) === undefined) continue
        relations.add(param.key)
        if (ownValue(given?.mayUseRecord, param.key) === undefined) {
            problems.push(`param '${param.key}' has no mayUseRecord`)
        }
    }
    for (const key of Object.keys(given?.mayUseRecord ?? {})) {
        if (!relations.has(key)) problems.push(`has no relation param '${key}'`)
    }
    const secrets = params.filter(
        (param): param is TypedParamDef => 'secret' in param && param.secret === true
    )
    // `core/rule_secrets` has one row for each action
    if (secrets.length > 1) problems.push('has more than one secret param')
    for (const { key, type } of secrets) {
        // The rule holds a mark in its place, which is a text
        if (type !== 'text') {
            problems.push(`param '${key}' is a secret, and its type is no text`)
        }
    }
    return problems
}

/** What is wrong with the entries of a package. Only core gives `ofCore`, which permits what it alone may define. */
export function entryProblems(
    pkg: string,
    definitions: AutomationDefinitions,
    parts: Given,
    ofCore?: OfCore
): string[] {
    const isCore = ofCore !== undefined
    const wrongForm = validateDefinitions(pkg, definitions, { allowSynthetic: isCore })
    // The checks below need definitions of the right form
    if (wrongForm.length > 0) return wrongForm

    const { triggers = [], actions = [] } = definitions
    const { schema } = parts
    const problems: string[] = []
    for (const trigger of triggers) {
        if ('synthetic' in trigger) continue
        const found = triggerProblems(schema, trigger)
        const isWaiting = ofCore?.waiting.includes(trigger.id) ?? false
        if (!isWaiting) {
            found.push(...partsProblems(schema, trigger, ownValue(parts.triggers, trigger.id)))
        }
        problems.push(...found.map(problem => `trigger '${trigger.id}': ${problem}`))
    }
    for (const action of actions) {
        const found = actionProblems(parts, action, isCore)
        problems.push(...found.map(problem => `action '${action.id}' ${problem}`))
    }
    for (const id of Object.keys(parts.triggers ?? {})) {
        if (!triggers.some(trigger => trigger.id === id)) problems.push(`no trigger '${id}'`)
    }
    for (const id of Object.keys(parts.actions ?? {})) {
        if (!actions.some(action => action.id === id)) problems.push(`no action '${id}'`)
    }
    for (const [name, given] of [
        ['sendGuards', parts.sendGuards],
        ['files', parts.files],
        ['recordLabels', parts.recordLabels],
    ] as const) {
        for (const address of Object.keys(given ?? {})) {
            const found = collectionProblems(schema, address)
            problems.push(...found.map(problem => `${name}: ${problem}`))
        }
    }
    for (const address of Object.keys(parts.recordLabels ?? {})) {
        if (packageOf(address) !== pkg) {
            problems.push(`recordLabels: '${address}' is of another package`)
        }
    }
    return problems.map(problem => `${pkg}: ${problem}`)
}
