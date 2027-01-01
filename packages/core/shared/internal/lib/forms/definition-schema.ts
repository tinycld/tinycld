import {
    type ComputeField,
    computedIssues,
} from '@tinycld/core/shared/internal/lib/forms/computed-validation'
import { DATE_RE } from '@tinycld/core/shared/internal/lib/forms/date-value'
import { computeExprSchema } from '@tinycld/core/shared/internal/lib/forms/expression'
import { keySchema } from '@tinycld/core/shared/internal/lib/forms/key'
import { listNames } from '@tinycld/core/shared/internal/lib/forms/messages'
import {
    PROBLEM_BY_KIND,
    type ValueSpec,
} from '@tinycld/core/shared/internal/lib/forms/value-problem'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type { FormHostBuiltin, FormHostDef } from '@tinycld/core/shared/lib/forms/host'
import { evaluateExpression } from '@tinycld/core/shared/lib/forms/logic'

/** `auto` sizes a field by its content (never wider than the row). */
export const FIELD_WIDTHS = ['full', 'half', 'third', 'quarter', 'auto'] as const
export type FieldWidth = (typeof FIELD_WIDTHS)[number]

export const CUSTOM_KINDS = [
    'text',
    'textarea',
    'number',
    'date',
    'toggle',
    'select',
    'user',
    'checklist',
    'richtext',
    'markdown',
    'file',
    'computed',
    'table',
] as const
export type CustomKind = (typeof CUSTOM_KINDS)[number]

export const KIND_NAMES: Record<CustomKind, string> = {
    text: 'Text',
    textarea: 'Long text',
    number: 'Number',
    date: 'Date',
    toggle: 'Toggle',
    select: 'Choice list',
    user: 'Person',
    checklist: 'Checklist',
    richtext: 'Rich text',
    markdown: 'Markdown',
    file: 'File',
    computed: 'Calculated value',
    table: 'Table',
}
export const FIELD_KINDS = [...CUSTOM_KINDS, 'builtin'] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

export { keySchema }

export const CONDITION_OPS = [
    'eq',
    'neq',
    'contains',
    'starts_with',
    'is_empty',
    'not_empty',
    'gt',
    'lt',
    'gte',
    'lte',
    'before',
    'after',
    'is_true',
    'is_false',
    'is',
    'is_not',
    'is_any_of',
    'all_done',
    'any_open',
] as const
export type ConditionOp = (typeof CONDITION_OPS)[number]

/** Operators the builder offers and the schema accepts, by the kind a condition reads. */
export const OPERATORS_BY_KIND: Record<string, readonly ConditionOp[]> = {
    text: ['eq', 'neq', 'contains', 'starts_with', 'is_empty', 'not_empty'],
    textarea: ['eq', 'neq', 'contains', 'starts_with', 'is_empty', 'not_empty'],
    richtext: ['is_empty', 'not_empty'],
    markdown: ['is_empty', 'not_empty'],
    number: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'is_empty', 'not_empty'],
    date: ['before', 'after', 'is_empty', 'not_empty'],
    toggle: ['is_true', 'is_false'],
    select: ['is', 'is_not', 'is_any_of', 'is_empty', 'not_empty'],
    user: ['is', 'is_not', 'is_any_of', 'is_empty', 'not_empty'],
    checklist: ['all_done', 'any_open', 'is_empty'],
    file: ['is_empty', 'not_empty'],
    computed: ['eq', 'neq', 'gt', 'lt', 'gte', 'lte', 'is_empty', 'not_empty'],
    table: ['is_empty', 'not_empty'],
    custom: ['is_empty', 'not_empty'],
    section: [],
}

const optionSchema = z.object({
    value: z.string().min(1).max(100),
    label: z.string().min(1).max(120),
})
export type SelectOption = z.infer<typeof optionSchema>

const base = {
    key: keySchema,
    page: keySchema,
    label: z.string().trim().min(1).max(120),
    description: z.string().max(500).optional(),
    width: z.enum(FIELD_WIDTHS).default('full'),
    /** The width on a form narrower than NARROW_BELOW; absent keeps the default mapping. */
    narrowWidth: z.enum(FIELD_WIDTHS).optional(),
    required: z.boolean().default(false),
    hidden: z.boolean().default(false),
    placeholder: z.string().max(200).optional(),
}

export const TABLE_COLUMN_KINDS = [
    'text',
    'number',
    'toggle',
    'date',
    'select',
    'user',
    'computed',
] as const

const DECIMALS = 'Use 0 to 6'
const decimalsSchema = z.number().int().min(0, DECIMALS).max(6, DECIMALS).default(0)

const columnBase = {
    key: keySchema,
    label: z.string().trim().min(1).max(120),
    required: z.boolean().default(false),
    hidden: z.boolean().default(false),
    /**
     * Enter (or the native return key) in this cell of the table's last row
     * adds a row. Set it on the last editable cell of a row.
     */
    addOnSubmit: z.boolean().optional(),
}

export const columnSchema = z.discriminatedUnion('kind', [
    z.object({
        ...columnBase,
        kind: z.literal('text'),
        maxLength: z.number().int().positive().max(10000).optional(),
    }),
    z.object({
        ...columnBase,
        kind: z.literal('number'),
        min: z.number().optional(),
        max: z.number().optional(),
    }),
    z.object({ ...columnBase, kind: z.literal('toggle') }),
    z.object({ ...columnBase, kind: z.literal('date') }),
    z.object({
        ...columnBase,
        kind: z.literal('select'),
        options: z.array(optionSchema).min(1),
    }),
    // One person: a cell has no room for a list
    z.object({ ...columnBase, kind: z.literal('user') }),
    z.object({
        ...columnBase,
        kind: z.literal('computed'),
        expression: computeExprSchema,
        decimals: decimalsSchema,
    }),
])
export type TableColumn = z.infer<typeof columnSchema>

/**
 * A host table built-in's column. It may name a component in the host's UI
 * module `components` map that draws its cell (a product picker, say). A custom
 * table column cannot: `columnSchema` strips the key, so a definition an admin
 * edits never mounts host code. The server never reads it.
 *
 * `flex` is the column's width weight on the wide grid (default 1), and
 * `minWidth` its floor in px there (whole px, 1 to 400): the slot is never
 * narrower, and width above the floors goes by weight. `align` places the
 * column's header text on the wide grid, so it lines up with a cell that draws
 * its value at the end (a number) or centered (default `center` for a toggle,
 * `start` otherwise). All three are host-only for the same reason, and
 * presentation only.
 */
export const hostColumnSchema = columnSchema.and(
    z.object({
        component: z.string().min(1).optional(),
        flex: z.number().positive().max(12).optional(),
        minWidth: z.number().int().min(1).max(400).optional(),
        align: z.enum(['start', 'center', 'end']).optional(),
    })
)
export type HostTableColumn = z.infer<typeof hostColumnSchema>

const customFieldSchema = z.discriminatedUnion('kind', [
    z.object({
        ...base,
        kind: z.literal('text'),
        maxLength: z.number().int().positive().max(10000).optional(),
    }),
    z.object({
        ...base,
        kind: z.literal('textarea'),
        rows: z.number().int().min(1).max(40).optional(),
        maxLength: z.number().int().positive().max(10000).optional(),
    }),
    z.object({
        ...base,
        kind: z.literal('number'),
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().positive().optional(),
    }),
    z.object({ ...base, kind: z.literal('date'), time: z.boolean().default(false) }),
    z.object({ ...base, kind: z.literal('toggle') }),
    z.object({
        ...base,
        kind: z.literal('select'),
        options: z.array(optionSchema).min(1),
        display: z.enum(['dropdown', 'radio', 'checkbox']).default('dropdown'),
        multiple: z.boolean().default(false),
    }),
    z.object({ ...base, kind: z.literal('user'), multiple: z.boolean().default(false) }),
    z.object({ ...base, kind: z.literal('checklist') }),
    z.object({ ...base, kind: z.literal('richtext'), collaborative: z.boolean().default(false) }),
    z.object({ ...base, kind: z.literal('markdown'), collaborative: z.boolean().default(false) }),
    z.object({
        ...base,
        kind: z.literal('file'),
        multiple: z.boolean().default(false),
        accept: z.array(z.string()).default([]),
        maxSizeMb: z.number().positive().max(100).default(10),
    }),
    z.object({
        ...base,
        kind: z.literal('computed'),
        expression: computeExprSchema,
        decimals: decimalsSchema,
    }),
    z.object({ ...base, kind: z.literal('table'), columns: z.array(columnSchema).min(1) }),
])
export type CustomField = z.infer<typeof customFieldSchema>

/** A host built-in placed on the form. Kind, storage and component come from the host at render time. */
const builtinRefSchema = z.object({ ...base, kind: z.literal('builtin') })
export type BuiltinFieldRef = z.infer<typeof builtinRefSchema>

// One discriminated union, not a union of two: zod then checks only the option the
// kind names, so a bad property is reported at its own path (fields.0.maxLength),
// not as "Invalid input" on the whole field.
export const fieldSchema = z.discriminatedUnion('kind', [
    ...customFieldSchema.options,
    builtinRefSchema,
])
export type FormField = z.infer<typeof fieldSchema>

export const pageSchema = z.object({
    key: keySchema,
    title: z.string().trim().min(1).max(120),
    description: z.string().max(500).optional(),
})
export type FormPage = z.infer<typeof pageSchema>

export { DATE_RE }
export const dateValueSchema = z.string().regex(DATE_RE, 'Use YYYY-MM-DD')

const todaySchema = z.strictObject({ today: z.tuple([]) })
export const EXPRESSION_HELP =
    'is not a value or a supported expression. Use a literal, {"today":[]}, {"me":[]} or ' +
    '{"addDays":[<date or {"today":[]}>, <whole days>]}'

/**
 * A default or set_value expression: a literal, or one of the picker's
 * expressions. Anything else would throw inside applyDefaults during render.
 */
export const expressionSchema = z.union([
    z.string(),
    z.number(),
    z.boolean(),
    z.null(),
    z.array(z.string()),
    todaySchema,
    z.strictObject({ me: z.tuple([]) }),
    z.strictObject({
        addDays: z.tuple([z.union([dateValueSchema, todaySchema]), z.number().int()]),
    }),
])
export type FormExpression = z.infer<typeof expressionSchema>

const conditionValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])
export const conditionSchema = z.object({
    field: keySchema,
    op: z.enum(CONDITION_OPS),
    value: conditionValue.optional(),
})
export type RuleCondition = z.infer<typeof conditionSchema>

const target = { field: keySchema.optional(), page: keySchema.optional() }
const hasOneTarget = ({ field, page }: { field?: string; page?: string }) =>
    (field === undefined) !== (page === undefined)
export const actionSchemas = {
    show: z.object({ action: z.literal('show'), ...target }).refine(hasOneTarget),
    hide: z.object({ action: z.literal('hide'), ...target }).refine(hasOneTarget),
    require: z.object({ action: z.literal('require'), field: keySchema }),
    set_options: z.object({
        action: z.literal('set_options'),
        field: keySchema,
        options: z.array(optionSchema).min(1),
    }),
    set_value: z.object({
        action: z.literal('set_value'),
        field: keySchema,
        value: expressionSchema.default(null),
    }),
}
// Not a plain union, which tries each action in turn: the rules then take much of the time that a hook has
const actionSchema = z.discriminatedUnion('action', [
    actionSchemas.show,
    actionSchemas.hide,
    actionSchemas.require,
    actionSchemas.set_options,
    actionSchemas.set_value,
])
export type RuleAction = z.infer<typeof actionSchema>

export const ruleSchema = z.object({
    key: keySchema,
    match: z.enum(['all', 'any']).default('all'),
    when: z.array(conditionSchema).min(1, 'Add at least one condition'),
    actions: z.array(actionSchema).min(1, 'Add at least one action'),
})
export type FormRule = z.infer<typeof ruleSchema>

export const definitionSchema = z
    .object({
        version: z.literal(1),
        pages: z
            .array(pageSchema)
            .min(1, 'Add at least one page, for example {"key":"main","title":"Main"}'),
        fields: z.array(fieldSchema),
        rules: z.array(ruleSchema).default([]),
        /** key → literal or one of the picker's expressions */
        defaults: z.record(keySchema, expressionSchema).default({}),
        submit: z.object({ required: z.array(keySchema).default([]) }).default({ required: [] }),
    })
    .superRefine((def, ctx) => {
        for (const { path, message } of definitionIssues(def))
            ctx.addIssue({ code: 'custom', path, message })
    })

export type FormDefinition = z.infer<typeof definitionSchema>
export type FormDefinitionInput = z.input<typeof definitionSchema>

export interface DefinitionIssue {
    path: (string | number)[]
    message: string
    /** What is allowed at the path, for a writer of the JSON. */
    hint?: string
}

/**
 * A field that is listed and cannot be read. The checks below count its key, so they report no reference to it, and
 * they do not report it as absent. `key` is '' when it has none that can be read.
 */
export interface UnreadField {
    key: string
    kind: 'unread'
    isBuiltin: boolean
}

/**
 * What the checks across a definition read: a definition, or the parts of a wrong one that can be read. A part that
 * cannot be read keeps its place, so each path keeps its index.
 */
export interface CheckedDefinition {
    pages: { key: string }[]
    fields: (FormField | UnreadField)[]
    rules: {
        key?: string
        when: (RuleCondition | undefined)[]
        actions: (RuleAction | undefined)[]
    }[]
    defaults: Record<string, unknown>
    submit: { required: (string | undefined)[] }
}

function operatorHint(kind: string): string {
    return `Use: ${listNames([...(OPERATORS_BY_KIND[kind] ?? [])])}`
}

/** The checks of `definitionSchema` that read more than one part of a definition. */
export function definitionIssues(def: CheckedDefinition): DefinitionIssue[] {
    const issues: DefinitionIssue[] = []
    const duplicateOptions = (options: SelectOption[], path: (string | number)[]) => {
        const values = new Set<string>()
        options.forEach((o, j) => {
            if (values.has(o.value))
                issues.push({
                    path: [...path, j, 'value'],
                    message: `duplicate option value ${o.value}`,
                })
            values.add(o.value)
        })
    }
    const pages = new Set<string>()
    def.pages.forEach((p, i) => {
        if (!p.key) return
        if (pages.has(p.key))
            issues.push({ path: ['pages', i, 'key'], message: `duplicate page key ${p.key}` })
        pages.add(p.key)
    })
    const pageHint = `Pages: ${listNames([...pages])}`
    const ruleKeys = new Set<string>()
    def.rules.forEach((r, i) => {
        if (!r.key) return
        if (ruleKeys.has(r.key))
            issues.push({ path: ['rules', i, 'key'], message: `duplicate rule key ${r.key}` })
        ruleKeys.add(r.key)
    })
    // The real kind of a built-in is only known with the host; validateDefinitionForHost checks it
    const kinds = new Map<string, string>()
    def.fields.forEach((f, i) => {
        if (!f.key) return
        if (kinds.has(f.key))
            issues.push({ path: ['fields', i, 'key'], message: `duplicate field key ${f.key}` })
        kinds.set(f.key, f.kind === 'unread' ? 'builtin' : f.kind)
        if (f.kind === 'unread') return
        if (f.kind === 'select') duplicateOptions(f.options, ['fields', i, 'options'])
        if (f.kind === 'table')
            f.columns.forEach((c, j) => {
                if (c.kind === 'select')
                    duplicateOptions(c.options, ['fields', i, 'columns', j, 'options'])
            })
        if (f.kind === 'number' && f.min !== undefined && f.max !== undefined && f.min > f.max)
            issues.push({ path: ['fields', i, 'min'], message: 'minimum is above maximum' })
        if (!pages.has(f.page))
            issues.push({
                path: ['fields', i, 'page'],
                message: `unknown page ${f.page}`,
                hint: pageHint,
            })
    })
    const computeFields: ComputeField[] = def.fields.map(f => {
        if (f.kind === 'computed') return { key: f.key, kind: f.kind, expression: f.expression }
        if (f.kind === 'table') return { key: f.key, kind: f.kind, columns: f.columns }
        return { key: f.key, kind: f.kind === 'unread' ? 'builtin' : f.kind }
    })
    // Not spread into push: a definition can have more problems than a call takes arguments
    for (const issue of computedIssues(computeFields, ['fields'])) issues.push(issue)
    const fieldHint = `Fields: ${listNames([...kinds.keys()].sort())}`
    const requireField = (key: string, path: (string | number)[]) => {
        if (!kinds.has(key)) issues.push({ path, message: `unknown field ${key}`, hint: fieldHint })
    }
    def.rules.forEach((r, ri) => {
        r.when.forEach((c, ci) => {
            if (!c) return
            requireField(c.field, ['rules', ri, 'when', ci, 'field'])
            const kind = kinds.get(c.field)
            if (kind && kind !== 'builtin' && !OPERATORS_BY_KIND[kind]?.includes(c.op)) {
                issues.push({
                    path: ['rules', ri, 'when', ci, 'op'],
                    message: `${c.op} is not valid for a ${kind} field`,
                    hint: operatorHint(kind),
                })
            }
            const valuePath = ['rules', ri, 'when', ci, 'value']
            if ((c.op === 'contains' || c.op === 'starts_with') && typeof c.value !== 'string')
                issues.push({ path: valuePath, message: `${c.op} needs a text value` })
            if (
                c.op === 'is_any_of' &&
                !(
                    Array.isArray(c.value) &&
                    c.value.length > 0 &&
                    c.value.every(x => typeof x === 'string')
                )
            )
                issues.push({ path: valuePath, message: 'is_any_of needs a list' })
        })
        r.actions.forEach((a, ai) => {
            if (!a) return
            if (a.action === 'set_options')
                duplicateOptions(a.options, ['rules', ri, 'actions', ai, 'options'])
            if ('field' in a && a.field)
                requireField(a.field, ['rules', ri, 'actions', ai, 'field'])
            if ('page' in a && a.page && !pages.has(a.page)) {
                issues.push({
                    path: ['rules', ri, 'actions', ai, 'page'],
                    message: `unknown page ${a.page}`,
                    hint: pageHint,
                })
            }
        })
    })
    for (const key of Object.keys(def.defaults)) requireField(key, ['defaults', key])
    def.submit.required.forEach((key, i) => {
        if (key !== undefined) requireField(key, ['submit', 'required', i])
    })
    return issues
}

// The kinds with no input yet: a form would show "not available yet", and a required one would block each new record.
// Task 15 of the forms lane builds them and takes them out of this list
const KINDS_NOT_BUILT: readonly CustomKind[] = ['richtext', 'markdown']

/**
 * False for a custom kind that a form of this host cannot have. The files of a record are rows of a collection of the
 * host, so a host that names none has nowhere to keep them.
 */
export function hostAllowsKind(host: FormHostDef, kind: CustomKind): boolean {
    if (KINDS_NOT_BUILT.includes(kind)) return false
    if (kind === 'file' && host.files === undefined) return false
    return host.kinds?.includes(kind) ?? true
}

/**
 * A column of persons needs the right that a field of persons needs: a form that visitors fill gives no list and no name
 * of a member. The other column kinds are of each host that has tables.
 */
export function hostAllowsColumnKind(host: FormHostDef, kind: TableColumn['kind']): boolean {
    return kind !== 'user' || hostAllowsKind(host, 'user')
}

function refusedColumnIssues(
    columns: readonly TableColumn[],
    host: FormHostDef,
    path: (string | number)[]
): DefinitionIssue[] {
    return columns.flatMap((column, j) =>
        hostAllowsColumnKind(host, column.kind)
            ? []
            : [
                  {
                      path: [...path, j, 'kind'],
                      message: `${KIND_NAMES.user} columns are not allowed in ${host.label}`,
                  },
              ]
    )
}

function refusedKind(host: FormHostDef, kind: CustomKind): string {
    if (host.kinds && !host.kinds.includes(kind))
        return `${KIND_NAMES[kind]} fields are not allowed in ${host.label}`
    if (KINDS_NOT_BUILT.includes(kind)) return `${KIND_NAMES[kind]} fields are not available yet`
    return `${host.label} has no file storage, so it cannot have a File field`
}

/**
 * Checks a definition against the host it belongs to.
 * Callers pass a definition that already passed `definitionSchema`; this function relies on it for
 * unique field keys, so "every builtin present exactly once" holds only after that check.
 */
export function validateDefinitionForHost(
    def: CheckedDefinition,
    host: FormHostDef
): DefinitionIssue[] {
    const issues: DefinitionIssue[] = []
    const builtins = new Map(host.builtin.map(b => [b.key, b]))
    const seen = new Set<string>()
    def.fields.forEach((f, i) => {
        if (f.kind === 'unread') {
            if (f.isBuiltin) seen.add(f.key)
            return
        }
        if (f.kind === 'builtin') {
            const b = builtins.get(f.key)
            if (!b)
                issues.push({
                    path: ['fields', i, 'key'],
                    message: `${f.key} is not a built-in field of ${host.label}`,
                })
            else if (f.hidden && hideLock(b))
                issues.push({
                    path: ['fields', i, 'hidden'],
                    message: `${f.key} is ${hideLock(b)} by the record and cannot be hidden`,
                })
            seen.add(f.key)
            return
        }
        if (!hostAllowsKind(host, f.kind))
            issues.push({ path: ['fields', i, 'kind'], message: refusedKind(host, f.kind) })
        if (f.kind === 'table') {
            const refused = refusedColumnIssues(f.columns, host, ['fields', i, 'columns'])
            for (const issue of refused) issues.push(issue)
        }
        if (builtins.has(f.key))
            issues.push({
                path: ['fields', i, 'key'],
                message: `${f.key} is a built-in field and cannot be a custom field`,
            })
        else if (host.columns.includes(f.key))
            issues.push({
                path: ['fields', i, 'key'],
                message: `${f.key} is a column of the record and cannot be a custom field`,
            })
        if ('collaborative' in f && f.collaborative && !host.collaborative) {
            issues.push({
                path: ['fields', i, 'collaborative'],
                message: `${host.label} does not support collaborative fields`,
            })
        }
    })
    for (const b of host.builtin)
        if (!seen.has(b.key))
            issues.push({ path: ['fields'], message: `missing built-in field ${b.key}` })
    for (const issue of hiddenRequiredIssues(def, host)) issues.push(issue)
    def.rules.forEach((r, ri) => {
        r.when.forEach((c, ci) => {
            const b = c && builtins.get(c.field)
            if (b && !OPERATORS_BY_KIND[b.kind]?.includes(c.op)) {
                issues.push({
                    path: ['rules', ri, 'when', ci, 'op'],
                    message: `${c.op} is not valid for a ${b.kind} field`,
                    hint: operatorHint(b.kind),
                })
            }
        })
    })
    const computeFields = def.fields.map(f => computeFieldOf(f, builtins))
    for (const issue of computedIssues(computeFields, ['fields'])) issues.push(issue)
    for (const issue of ownerValueIssues(def, builtins)) issues.push(issue)
    return issues
}

/** Any day and any user: a check reads only the shape and the length of the value. */
const SAMPLE_CONTEXT = { today: '2000-01-01', userId: 'user' }

/** What a value of the field must be. Of the built-ins, a record checks only a text and a number. */
function specOf(
    f: FormField | UnreadField,
    givenOptions: ReadonlyMap<string, SelectOption[]>,
    builtins: Map<string, FormHostBuiltin>
): ValueSpec | null {
    if (f.kind === 'unread') return null
    if (f.kind === 'builtin') {
        const b = builtins.get(f.key)
        if (b?.kind !== 'text' && b?.kind !== 'number') return null
        return { kind: b.kind, label: f.label, maxLength: b.maxLength }
    }
    if (f.kind !== 'select') return f
    return { ...f, options: [...f.options, ...(givenOptions.get(f.key) ?? [])] }
}

/**
 * The options that rules give each field: a rule can give the field other options at the time that the value is in it.
 * One pass over the rules for all fields: a pass for each field takes too long for a large definition.
 */
function givenOptionsOf(rules: CheckedDefinition['rules']): Map<string, SelectOption[]> {
    const given = new Map<string, SelectOption[]>()
    for (const rule of rules) {
        for (const action of rule.actions) {
            if (action?.action !== 'set_options') continue
            const options = given.get(action.field) ?? []
            // Not spread into push: an action can have more options than a call takes arguments
            for (const option of action.options) options.push(option)
            given.set(action.field, options)
        }
    }
    return given
}

/**
 * The defaults and the `set_value` values that the field itself refuses. The user cannot correct one in a hidden field,
 * so the server would refuse each record of the form.
 */
function ownerValueIssues(
    def: CheckedDefinition,
    builtins: Map<string, FormHostBuiltin>
): DefinitionIssue[] {
    const issues: DefinitionIssue[] = []
    const givenOptions = givenOptionsOf(def.rules)
    const specs = new Map(def.fields.map(f => [f.key, specOf(f, givenOptions, builtins)]))
    const check = (key: string, raw: unknown, path: (string | number)[], suffix = '') => {
        const spec = specs.get(key)
        // An expression that cannot be read has its own problem
        if (!spec || !expressionSchema.safeParse(raw).success) return
        const value = evaluateExpression(raw, SAMPLE_CONTEXT)
        // A form sends a cleared number as no value
        if (value === null || value === undefined || (value === '' && spec.kind === 'number'))
            return
        const label = `${spec.label}${suffix}`
        const problem =
            spec.kind === 'table'
                ? `${label} must be a list of rows`
                : PROBLEM_BY_KIND[spec.kind]({ ...spec, label }, value)
        if (problem) issues.push({ path, message: problem })
    }
    for (const [key, value] of Object.entries(def.defaults))
        check(key, value, ['defaults', key], ' default')
    def.rules.forEach((r, ri) => {
        r.actions.forEach((a, ai) => {
            if (a?.action === 'set_value')
                check(a.field, a.value, ['rules', ri, 'actions', ai, 'value'])
        })
    })
    return issues
}

function computeFieldOf(
    f: FormField | UnreadField,
    builtins: Map<string, FormHostBuiltin>
): ComputeField {
    if (f.kind === 'unread') return { key: f.key, kind: 'builtin' }
    if (f.kind === 'builtin') {
        const b = builtins.get(f.key)
        return {
            key: f.key,
            kind: b?.kind ?? 'custom',
            expression: b?.expression,
            columns: b?.columns,
        }
    }
    if (f.kind === 'computed') return { key: f.key, kind: f.kind, expression: f.expression }
    if (f.kind === 'table') return { key: f.key, kind: f.kind, columns: f.columns }
    return { key: f.key, kind: f.kind }
}

/** Why a built-in may never be hidden: the record requires it, or it is locked. */
function hideLock(b: FormHostBuiltin | undefined): 'required' | 'locked' | null {
    if (b?.required) return 'required'
    if (b?.locked) return 'locked'
    return null
}

/**
 * A rule may not hide a built-in the host requires or locks, nor a page that
 * holds one.
 */
function hiddenRequiredIssues(def: CheckedDefinition, host: FormHostDef): DefinitionIssue[] {
    const builtins = new Map(host.builtin.map(b => [b.key, b]))
    // The first locked field of each page, found one time: a search of all fields for each action takes too long
    const heldOnPage = new Map<string, FormField>()
    for (const f of def.fields) {
        if (f.kind !== 'builtin' || heldOnPage.has(f.page)) continue
        if (hideLock(builtins.get(f.key))) heldOnPage.set(f.page, f)
    }
    const issues: DefinitionIssue[] = []
    def.rules.forEach((r, ri) => {
        r.actions.forEach((a, ai) => {
            if (a?.action !== 'hide') return
            const path = ['rules', ri, 'actions', ai]
            const held = a.page ? heldOnPage.get(a.page) : undefined
            if (held)
                issues.push({
                    path: [...path, 'page'],
                    message: `page ${a.page} holds ${hideLock(builtins.get(held.key))} field ${held.key}`,
                })
            const lock = a.field ? hideLock(builtins.get(a.field)) : null
            if (lock)
                issues.push({
                    path: [...path, 'field'],
                    message: `cannot hide ${lock} field ${a.field}`,
                })
        })
    })
    return issues
}
