import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import { sameValue } from '@tinycld/core/shared/internal/lib/forms/same-value'
import {
    isLongerThan,
    TEXT_DEFAULT_MAX,
    tooLongText,
} from '@tinycld/core/shared/internal/lib/forms/value-problem'
import { z } from '@tinycld/core/shared/internal/lib/zod-config'
import type { ZodTypeAny } from 'zod'
import {
    type CustomField,
    dateValueSchema,
    type FormDefinition,
    type FormField,
    type HostTableColumn,
    type TableColumn,
} from './definition'
import { type FormHostBuiltin, type FormHostDef, findBuiltin, type HostRowKind } from './host'
import type { FormState, FormValues } from './logic'
import { completeTableRows } from './table-rows'

export interface ChecklistItem {
    id: string
    text: string
    done: boolean
}
export type TableRow = { id: string } & Record<string, unknown>
export const checklistItemSchema = z.object({
    id: z.string().min(1),
    text: z.string(),
    done: z.boolean(),
})

/** Resolves what a field really is: a custom field as declared, or the host builtin behind a builtin ref. */
export function resolveKind(
    host: FormHostDef,
    field: FormField
): { kind: string; builtin?: FormHostBuiltin; custom?: CustomField } {
    if (field.kind === 'builtin') {
        const builtin = findBuiltin(host, field.key)
        return { kind: builtin?.kind ?? 'custom', builtin }
    }
    return { kind: field.kind, custom: field }
}

/** True when the field's value travels in the submit payload (not rows, sections or collaborative text). */
export function isSubmittedKind(host: FormHostDef, field: FormField): boolean {
    const { kind, builtin, custom } = resolveKind(host, field)
    if (kind === 'section') return false
    if (builtin?.storage === 'rows') return false
    if (builtin?.collaborative) return false
    if (custom && 'collaborative' in custom && custom.collaborative) return false
    return true
}

interface KindSchemaInput {
    custom?: CustomField
    builtin?: FormHostBuiltin
    required: boolean
    multiple: boolean
    missing: string
    label: string
    options?: { value: string }[]
    /** What the record has. The server takes it as it is, also when the limits changed later. */
    stored?: unknown
}

/**
 * A required field with no value at all (never typed, so not even `''`) must
 * read as missing, not as zod's "expected string, received undefined".
 */
function absent(missing: string) {
    return {
        error: (issue: { input?: unknown }) =>
            issue.input === undefined || issue.input === null ? missing : undefined,
    }
}

function textLimit({ custom, builtin }: KindSchemaInput): number | undefined {
    if (custom?.kind === 'text' || custom?.kind === 'textarea')
        return custom.maxLength ?? TEXT_DEFAULT_MAX
    return builtin?.kind === 'text' ? builtin.maxLength : undefined
}

/** As the server counts: by characters, not by the UTF-16 units of `max` of the schema library. */
const textWithin = (text: z.ZodString, max: number, label: string, stored?: unknown) =>
    text.refine(value => value === stored || !isLongerThan(value, max), tooLongText(label, max))

function textSchema(input: KindSchemaInput): ZodTypeAny {
    const { required, missing, label } = input
    let t = z.string(absent(missing))
    const limit = textLimit(input)
    if (limit) t = textWithin(t, limit, label, input.stored)
    return required ? t.trim().min(1, missing) : t.nullable()
}

/** The number input holds `''` while cleared: that is no value, not a wrong one. */
const blankToNull = (value: unknown) => (value === '' ? null : value)

/** The number input can also hold a typed text that is no number, or a number outside the limits. */
function numberWithin(missing: string, { min, max }: { min?: number; max?: number }) {
    let n = z.number({ error: ({ input }) => (input == null ? missing : 'Enter a number') })
    if (min !== undefined) n = n.min(min, `Enter ${min} or more`)
    if (max !== undefined) n = n.max(max, `Enter ${max} or less`)
    return n
}

function numberSchema({ custom, required, missing }: KindSchemaInput): ZodTypeAny {
    const n = numberWithin(missing, custom?.kind === 'number' ? custom : {})
    return z.preprocess(blankToNull, required ? n : n.nullable())
}

function dateSchema({ custom, required, missing }: KindSchemaInput): ZodTypeAny {
    // A built-in date is a record column in the database's own format; a custom date is
    // stored as typed, so it has the shape the server checks (DATE_RE).
    const d = custom ? dateValueSchema : z.string()
    return required ? z.string(absent(missing)).min(1, missing).pipe(d) : d.nullable()
}

/** One of `values`. The text of the schema library would name the values of the code. */
function choiceSchema(values: [string, ...string[]], missing: string) {
    return z.enum(values, {
        error: ({ input }) =>
            input === undefined || input === null ? missing : 'Choose one of the options',
    })
}

function selectSchema(input: KindSchemaInput): ZodTypeAny {
    const { custom, required, multiple, missing, label, options } = input
    const allowed = (options ?? (custom?.kind === 'select' ? custom.options : [])).map(o => o.value)
    const one =
        allowed.length > 0
            ? choiceSchema(allowed as [string, ...string[]], missing)
            : z.never({ message: `${label} has no options` })
    if (!multiple) return required ? one : one.nullable()
    const many = z.array(one, absent(missing))
    return required ? many.min(1, missing) : many.nullable()
}

function idSchema({ required, multiple, missing }: KindSchemaInput): ZodTypeAny {
    if (!multiple)
        return required ? z.string(absent(missing)).min(1, missing) : z.string().nullable()
    const many = z.array(z.string(), absent(missing))
    return required ? many.min(1, missing) : many.nullable()
}

function listSchema({ required, missing }: KindSchemaInput): ZodTypeAny {
    const items = z.array(checklistItemSchema, absent(missing))
    return required ? items.min(1, missing) : items.nullable()
}

function anySchema({ required, missing }: KindSchemaInput): ZodTypeAny {
    if (!required) return z.unknown()
    return z.unknown().refine(v => v !== null && v !== undefined && v !== '', missing)
}

/**
 * A needed cell that is empty or only spaces is missing, so it
 * gets `<Label> is required` before the select or date format check. The value is not trimmed.
 */
const filledCell = (missing: string) =>
    z.string(absent(missing)).refine(s => s.trim() !== '', { message: missing, abort: true })

/** `requiredHere`: the row's kind lists the column in its `required`. */
function columnSchemaFor(c: TableColumn, requiredHere = false): ZodTypeAny {
    const needed = (c.required || requiredHere) && !c.hidden
    const missing = `${c.label} is required`
    const optional = (s: ZodTypeAny) => s.nullable().optional()
    switch (c.kind) {
        case 'text': {
            const text = z.string(absent(missing))
            const t = textWithin(text, c.maxLength ?? TEXT_DEFAULT_MAX, c.label)
            return needed ? t.trim().min(1, missing) : optional(t)
        }
        case 'number': {
            const n = numberWithin(missing, c)
            return z.preprocess(blankToNull, needed ? n : optional(n))
        }
        case 'toggle':
            return optional(z.boolean())
        case 'date':
            return needed ? filledCell(missing).pipe(dateValueSchema) : optional(dateValueSchema)
        case 'select': {
            const values = c.options.map(o => o.value) as [string, ...string[]]
            const one = choiceSchema(values, missing)
            return needed ? filledCell(missing).pipe(one) : optional(one)
        }
        case 'user':
            return needed ? filledCell(missing) : optional(z.string())
        case 'computed':
            // The engine overwrites it; whatever the client held is not validated.
            return z.unknown().optional()
    }
}

/**
 * A host table with row kinds checks each row against its own kind's columns
 * only (a description line has no product). The `kind` cell picks the
 * schema, so a row of a kind the table lacks is refused at `kind`. A column
 * is required on a row when it is table-wide `required` or in the kind's
 * own `required` list.
 */
function kindRowSchema(columns: readonly TableColumn[], rowKinds: HostRowKind[]): ZodTypeAny {
    const byKey = new Map(columns.map(c => [c.key, c]))
    const [first, ...rest] = rowKinds.map(kind => {
        const shape: Record<string, ZodTypeAny> = {
            id: z.string().min(1),
            kind: z.literal(kind.key),
        }
        const requiredHere = new Set(kind.required ?? [])
        for (const key of kind.columns) {
            const column = byKey.get(key)
            if (column) shape[key] = columnSchemaFor(column, requiredHere.has(key))
        }
        return z.object(shape).passthrough()
    })
    return z.discriminatedUnion('kind', [first, ...rest], {
        error: 'This table has no rows of this kind',
    })
}

function tableSchema(input: KindSchemaInput): ZodTypeAny {
    const { custom, builtin, required, missing, stored } = input
    const columns = custom?.kind === 'table' ? custom.columns : (builtin?.columns ?? [])
    const rowKinds = builtin?.rowKinds
    const shape: Record<string, ZodTypeAny> = { id: z.string().min(1) }
    for (const c of columns) shape[c.key] = columnSchemaFor(c)
    const row = rowKinds ? kindRowSchema(columns, rowKinds) : z.object(shape).passthrough()
    const rows = z.array(row, absent(missing))
    const table = required ? rows.min(1, missing) : rows.nullable()
    return Array.isArray(stored) ? withStoredCells(table, stored) : table
}

/** Takes a cell as the record has it: else one old cell would refuse each change of its table. */
function withStoredCells(table: ZodTypeAny, stored: unknown[]): ZodTypeAny {
    return z.unknown().superRefine((rows, ctx) => {
        for (const issue of table.safeParse(rows).error?.issues ?? [])
            if (!isStoredCell(rows, stored, issue.path)) ctx.addIssue({ ...issue })
    })
}

const SCHEMA_BY_KIND: Record<string, (input: KindSchemaInput) => ZodTypeAny> = {
    text: textSchema,
    textarea: textSchema,
    richtext: textSchema,
    markdown: textSchema,
    number: numberSchema,
    toggle: ({ required, missing }) =>
        required ? z.literal(true, { message: missing }) : z.boolean().nullable(),
    date: dateSchema,
    select: selectSchema,
    user: idSchema,
    file: idSchema,
    checklist: listSchema,
    table: tableSchema,
}

function schemaFor(
    host: FormHostDef,
    field: FormField,
    required: boolean,
    options?: { value: string }[],
    stored?: unknown
): ZodTypeAny {
    const { kind, custom, builtin } = resolveKind(host, field)
    const multiple =
        (custom && 'multiple' in custom && custom.multiple) || builtin?.multiple || false
    const build = SCHEMA_BY_KIND[kind] ?? anySchema
    const s = build({
        custom,
        builtin,
        required,
        multiple,
        missing: `${field.label} is required`,
        label: field.label,
        options,
        stored,
    })
    return required ? s : s.optional()
}

/** A host component's value schema, keyed by the built-in's component name. */
export type HostSchemas = Readonly<Record<string, ZodTypeAny>>

/**
 * Core still owns presence: a missing required value reads as every other kind's missing
 * text (`''` counts as missing), and an optional one passes null or undefined. Any other value,
 * `''` on an optional field included, goes to the host schema.
 */
function hostValueSchema(own: ZodTypeAny, required: boolean, missing: string): ZodTypeAny {
    if (!required) return own.nullable().optional()
    return z
        .unknown()
        .refine(v => v !== null && v !== undefined && v !== '', missing)
        .pipe(own)
}

/**
 * The submit schema for the fields visible in this state. Rows, sections and collaborative text are
 * excluded. A custom built-in whose component is a key of `schemas` takes that schema.
 * `recordSchema` is the host's whole-record check, run after the field schemas. It reads what
 * `recordOf` makes of the values: the record as the save leaves it. A hidden value that is not
 * sent must not stop the save.
 */
export function buildSchema(
    def: FormDefinition,
    host: FormHostDef,
    state: FormState,
    schemas: HostSchemas = {},
    recordSchema?: ZodTypeAny,
    recordOf: (values: FormValues) => FormValues = values => values,
    /** The values of a stored record. A text or a cell that is as it was stored is not too long. */
    stored: Readonly<FormValues> = {}
) {
    const shape: Record<string, ZodTypeAny> = {}
    for (const f of def.fields) {
        // A host table's rows are not submitted with the record, but they are validated here.
        if (!isSubmittedKind(host, f) && !isHostTable(host, f)) continue
        const { kind, builtin } = resolveKind(host, f)
        if (kind === 'computed') continue
        const st = state.fields[f.key]
        if (!st?.visible) continue
        // A host component knows its value's shape and its own messages; core cannot
        // read them from the definition.
        const own = kind === 'custom' && builtin?.component ? schemas[builtin.component] : undefined
        if (own) shape[f.key] = hostValueSchema(own, st.required, `${f.label} is required`)
        else shape[f.key] = schemaFor(host, f, st.required, st.options, stored[f.key])
    }
    // Passthrough keeps hidden, row and collaborative values in the output, so the resolver can
    // hand them to splitValues. Only the keys in `shape` are validated.
    const fields = z.object(shape).passthrough()
    if (!recordSchema) return fields
    // A host's cross-field rules (a due date after a date, a document total) need the
    // whole record, and the same resolver must report them as field errors. `when`
    // runs the check even after a field failed, so every error shows at once.
    return fields.superRefine(
        (values, ctx) => {
            const result = recordSchema.safeParse(recordOf(values))
            if (!result.success) for (const issue of result.error.issues) ctx.addIssue({ ...issue })
        },
        { when: () => true }
    )
}

export interface SplitValues {
    columns: Record<string, unknown>
    fields: Record<string, unknown>
    rows: Record<string, ChecklistItem[]>
    /** Rows of a host `table` built-in, which live in the host's own collection. */
    tables: Record<string, TableRow[]>
}

/** Routes each value to the record column, the custom-field JSON column, or its own rows table. */
export function splitValues(
    host: FormHostDef,
    def: FormDefinition,
    values: FormValues
): SplitValues {
    const out: SplitValues = { columns: {}, fields: {}, rows: {}, tables: {} }
    for (const f of def.fields) {
        const v = values[f.key]
        if (v === undefined) continue
        const { kind, builtin } = resolveKind(host, f)
        if (kind === 'section') continue
        if (builtin?.storage === 'rows') {
            if (kind === 'table') out.tables[f.key] = Array.isArray(v) ? (v as TableRow[]) : []
            else out.rows[f.key] = Array.isArray(v) ? (v as ChecklistItem[]) : []
        } else if (builtin) out.columns[f.key] = v
        else out.fields[f.key] = v
    }
    return out
}

function storedValueOf(
    host: FormHostDef,
    field: FormField,
    record: Record<string, unknown>,
    rows: Record<string, ChecklistItem[]>,
    tables: Record<string, TableRow[]>
): unknown {
    const { kind, builtin } = resolveKind(host, field)
    // A host table the caller did not load stays undefined, so totals over it keep their stored value.
    if (builtin?.storage === 'rows')
        return kind === 'table' ? tables[field.key] : (rows[field.key] ?? [])
    if (builtin) return record[field.key]
    const json = (record[host.fieldsColumn] ?? {}) as Record<string, unknown>
    return json[field.key]
}

/** The inverse of splitValues. A null JSON column reads as no custom values. */
export function mergeValues(
    host: FormHostDef,
    def: FormDefinition,
    record: Record<string, unknown>,
    rows: Record<string, ChecklistItem[]> = {},
    tables: Record<string, TableRow[]> = {}
): FormValues {
    const out: FormValues = {}
    for (const f of def.fields) {
        if (resolveKind(host, f).kind === 'section') continue
        const value = storedValueOf(host, f, record, rows, tables)
        const columns = tableColumnsOf(host, f)
        out[f.key] =
            columns && Array.isArray(value)
                ? completeTableRows(columns, value as TableRow[])
                : value
    }
    return out
}

/** A host table built-in: its rows live in the host's own collection. */
export function isHostTable(host: FormHostDef, field: FormField): boolean {
    const { kind, builtin } = resolveKind(host, field)
    return kind === 'table' && builtin?.storage === 'rows'
}

/** A table field's columns, custom or host; undefined for any other field. */
export function tableColumnsOf(host: FormHostDef, field: FormField): HostTableColumn[] | undefined {
    const { kind, custom, builtin } = resolveKind(host, field)
    if (kind !== 'table') return undefined
    if (custom?.kind === 'table') return custom.columns
    return builtin?.columns
}

/** No rows in every table, so a new record's totals read as 0, not as rows not loaded. */
export function emptyTablesOf(def: FormDefinition, host: FormHostDef): FormValues {
    const out: FormValues = {}
    for (const f of def.fields) if (tableColumnsOf(host, f)) out[f.key] = []
    return out
}

export function computedKeysOf(def: FormDefinition, host: FormHostDef): string[] {
    return def.fields.filter(f => resolveKind(host, f).kind === 'computed').map(f => f.key)
}

/**
 * The values without each hidden one that `isWrongHidden` finds. The schema does not check a hidden field, but the
 * server does: it would refuse the whole record for a value that the user cannot see. On an update, the stored value
 * stays. The server takes a stored value that did not change, so it is not wrong, also when the limits changed later. A
 * table goes or stays with all its rows.
 */
export function withoutHiddenWrongValues(
    def: FormDefinition,
    host: FormHostDef,
    state: FormState,
    values: FormValues,
    /** The values of the record before the edit. A new record has none, or `emptyTablesOf`. */
    stored: FormValues = {}
): FormValues {
    const out: FormValues = { ...values }
    for (const f of def.fields) {
        if (state.fields[f.key]?.visible) continue
        const value = values[f.key]
        const old = stored[f.key]
        if (!sameValue(value, old) && isWrongHidden(host, f, state, value, old)) delete out[f.key]
    }
    return out
}

/** True when the cell at the path of an error holds what the stored row with the same id has. */
function isStoredCell(rows: unknown, stored: unknown, [index, column]: PropertyKey[]): boolean {
    if (!Array.isArray(rows) || !Array.isArray(stored)) return false
    if (typeof index !== 'number' || typeof column !== 'string') return false
    const row = rows[index]
    const old = stored.find(({ id }) => id === row.id)
    return old !== undefined && sameValue(blankToNull(row[column]), blankToNull(old[column]))
}

/**
 * True for a value of a field that is not shown, when the field refuses it: a text or a number outside the limits in a
 * number field, in a choice list a value that the options of the moment do not have, and a table with a cell that its
 * column refuses. Nobody can correct it. A cell as `stored` has it is not wrong, because the server takes it.
 */
export function isWrongHidden(
    host: FormHostDef,
    field: FormField,
    state: FormState,
    value: unknown,
    stored?: unknown
): boolean {
    const { kind } = resolveKind(host, field)
    if (kind !== 'number' && kind !== 'select' && kind !== 'table') return false
    const options = state.fields[field.key]?.options
    const { error } = schemaFor(host, field, false, options).safeParse(value)
    if (!error) return false
    return kind !== 'table' || error.issues.some(({ path }) => !isStoredCell(value, stored, path))
}

/** The values with every table's rows completed and a cleared number as null. */
export function completeTables(
    def: FormDefinition,
    host: FormHostDef,
    values: FormValues
): FormValues {
    const out: FormValues = { ...values }
    for (const f of def.fields) {
        const columns = tableColumnsOf(host, f)
        const rows = out[f.key]
        if (columns && Array.isArray(rows))
            out[f.key] = completeTableRows(columns, rows as TableRow[])
        if (resolveKind(host, f).kind === 'number' && f.key in out)
            out[f.key] = blankToNull(out[f.key])
    }
    return out
}

/** What a write sends: every table's rows completed, a cleared number as null, then the computed values. */
export function prepareValues(
    def: FormDefinition,
    host: FormHostDef,
    values: FormValues
): FormValues {
    return applyComputed(def, host, completeTables(def, host, values))
}
