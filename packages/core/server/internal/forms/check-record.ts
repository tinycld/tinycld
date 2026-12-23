// The checks and the computed values of a record of a form host. No `ferrobase:server` here: the hooks of a package
// and the public routes call these functions with what they have.
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { applyComputed } from '@tinycld/core/shared/internal/lib/forms/compute'
import { shown } from '@tinycld/core/shared/internal/lib/forms/messages'
import {
    type CustomField,
    DATE_RE,
    type FormDefinition,
    type FormField,
    type TableColumn,
} from '@tinycld/core/shared/lib/forms/definition'
import {
    type FormHostBuiltin,
    type FormHostDef,
    findBuiltin,
} from '@tinycld/core/shared/lib/forms/host'
import {
    evaluate,
    type FormState,
    type FormValues,
    isEmpty,
} from '@tinycld/core/shared/lib/forms/logic'

export type Row = Record<string, unknown>

export interface CheckInput {
    host: FormHostDef
    /** The form of the record, as it is stored. */
    definition: FormDefinition
    /** The other forms of the host. It is called only for a key that `definition` does not have. */
    siblings: () => Promise<FormDefinition[]>
    record: Row
    /** The stored record, and null for a create. */
    old: Row | null
}

/** Ids of users that the write adds to a person field. The caller checks that they are users. */
export interface People {
    key: string
    label: string
    ids: string[]
}

export interface Checked {
    /** A copy of the record with the computed values. */
    record: Row
    /** By column, or by `<fieldsColumn>.<key>`. */
    errors: Record<string, string>
    people: People[]
}

const isObject = (value: unknown): value is Row =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** A key of a field can be a name of `Object.prototype`, such as `constructor`. */
export const own = (row: Row, key: string): unknown =>
    Object.hasOwn(row, key) ? row[key] : undefined

/** The custom values of a record: an empty column is none, and null is a column with no object. */
export function fieldsOf(host: FormHostDef, record: Row): Row | null {
    const fields = record[host.fieldsColumn] ?? {}
    return isObject(fields) ? fields : null
}

/** The values that the rules and the formulas read: built-ins from their columns, custom keys from the JSON column. */
export function recordValues(host: FormHostDef, def: FormDefinition, record: Row): FormValues {
    const fields = fieldsOf(host, record) ?? {}
    const values: FormValues = {}
    for (const f of def.fields) {
        if (f.kind !== 'builtin') values[f.key] = own(fields, f.key) ?? null
        else if (findBuiltin(host, f.key)?.storage === 'column')
            values[f.key] = record[f.key] ?? null
    }
    return values
}

function withComputed(
    host: FormHostDef,
    def: FormDefinition,
    record: Row,
    values: FormValues
): Row {
    const stored = fieldsOf(host, record) ?? {}
    const fields = { ...stored }
    const out = { ...record }
    let isChanged = false
    for (const f of def.fields) {
        const value = values[f.key]
        if (value === undefined) continue
        if (f.kind === 'computed' || f.kind === 'table') {
            const isAbsent = value === null && !Object.hasOwn(stored, f.key)
            if (isAbsent || isSame(own(stored, f.key), value)) continue
            fields[f.key] = value
            isChanged = true
        } else if (f.kind === 'builtin' && findBuiltin(host, f.key)?.kind === 'computed') {
            out[f.key] = value
        }
    }
    if (isChanged) out[host.fieldsColumn] = fields
    return out
}

/** What the check of a value needs from a custom field, a column of a table or a text built-in. */
interface ValueSpec {
    kind: CustomField['kind']
    label: string
    maxLength?: number
    min?: number
    max?: number
    multiple?: boolean
    options?: readonly { value: string }[]
}

function textProblem({ label, maxLength }: ValueSpec, value: unknown) {
    if (typeof value !== 'string') return `${label} must be text`
    if (maxLength !== undefined && [...value].length > maxLength) return `${label} is too long`
    return null
}

function selectProblem({ label, multiple, options = [] }: ValueSpec, value: unknown) {
    const allowed = new Set<unknown>(options.map(option => option.value))
    if (!multiple) return allowed.has(value) ? null : `${label} is not one of its options`
    if (!Array.isArray(value)) return `${label} must be a list`
    return value.every(item => allowed.has(item))
        ? null
        : `${label} has a value that is not an option`
}

function personProblem({ label, multiple }: ValueSpec, value: unknown) {
    if (!multiple) return typeof value === 'string' ? null : `${label} must be an id`
    if (!Array.isArray(value)) return `${label} must be a list`
    return value.every(item => typeof item === 'string') ? null : `${label} must be a list of ids`
}

function fileProblem({ label, multiple }: ValueSpec, value: unknown) {
    if (!multiple) return typeof value === 'string' ? null : `${label} must be an id`
    return Array.isArray(value) ? null : `${label} must be a list`
}

function checklistProblem({ label }: ValueSpec, value: unknown) {
    if (!Array.isArray(value)) return `${label} must be a list`
    for (const item of value) {
        if (!isObject(item)) return `${label} has a bad item`
        if (typeof item.id !== 'string') return `${label} has an item without an id`
    }
    return null
}

const numberProblem = ({ label, min, max }: ValueSpec, value: unknown) => {
    if (typeof value !== 'number') return `${label} must be a number`
    if (min !== undefined && value < min) return `${label} is below its minimum`
    if (max !== undefined && value > max) return `${label} is above its maximum`
    return null
}

const PROBLEM_BY_KIND: Record<
    Exclude<CustomField['kind'], 'table'>,
    (spec: ValueSpec, value: unknown) => string | null
> = {
    text: textProblem,
    textarea: textProblem,
    richtext: textProblem,
    markdown: textProblem,
    number: numberProblem,
    computed: numberProblem,
    select: selectProblem,
    user: personProblem,
    file: fileProblem,
    checklist: checklistProblem,
    date: ({ label }, value) =>
        typeof value === 'string' && DATE_RE.test(value)
            ? null
            : `${label} must be a date (YYYY-MM-DD)`,
    toggle: ({ label }, value) =>
        typeof value === 'boolean' ? null : `${label} must be on or off`,
}

/** A cell that a required column refuses. */
const isBlank = (value: unknown) =>
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')

const isNeverRequired = (column: TableColumn) =>
    column.hidden || column.kind === 'toggle' || column.kind === 'computed'

const rowsById = (rows: unknown) =>
    new Map(
        (Array.isArray(rows) ? rows : [])
            .filter(isObject)
            .flatMap(row => (typeof row.id === 'string' ? [[row.id, row] as const] : []))
    )

/**
 * A cell that the write leaves as it was in the stored row with the same id is not checked again, as a field. So an edit
 * of the columns never blocks a later write. Computed cells are those of the server.
 */
function tableProblem(
    label: string,
    columns: readonly TableColumn[],
    value: unknown,
    stored: unknown
): string | null {
    if (!Array.isArray(value)) return `${label} must be a list of rows`
    const byKey = new Map(columns.map(column => [column.key, column]))
    const storedRows = rowsById(stored)
    for (const row of value) {
        if (!isObject(row)) return `${label} has a bad row`
        const { id } = row
        if (typeof id !== 'string' || id === '') return `${label} has a row without an id`
        const old = storedRows.get(id)
        const isUnchanged = (key: string) =>
            old !== undefined &&
            Object.hasOwn(old, key) === Object.hasOwn(row, key) &&
            isSame(own(old, key), own(row, key))
        for (const [key, cell] of Object.entries(row)) {
            if (key === 'id' || isUnchanged(key)) continue
            const column = byKey.get(key)
            if (column === undefined) return `${label} has an unknown column ${key}`
            if (column.kind === 'computed' || cell === null) continue
            const problem = PROBLEM_BY_KIND[column.kind](column, cell)
            if (problem !== null) return `${label}: ${problem}`
        }
        for (const column of columns) {
            if (!column.required || isNeverRequired(column) || isUnchanged(column.key)) continue
            if (isBlank(own(row, column.key))) return `${label}: ${column.label} is required`
        }
    }
    return null
}

function valueProblem(field: CustomField, value: unknown, stored: unknown): string | null {
    if (value === null) return null
    if (field.kind === 'table') return tableProblem(field.label, field.columns, value, stored)
    return PROBLEM_BY_KIND[field.kind](field, value)
}

/** A value that the write changes, with the field that says what it must be. */
interface Change {
    key: string
    value: unknown
    stored: unknown
    field: FormField | undefined
    /** The form of the record has the field, so its rules can change the options. */
    isOwnField: boolean
}

/** A value that the write leaves as it was is not checked: an edit of the form never blocks an old record. */
async function changesOf(input: CheckInput, fields: Row): Promise<Change[]> {
    const { definition, siblings } = input
    const stored = input.old === null ? {} : (fieldsOf(input.host, input.old) ?? {})
    const ownFields = new Map(definition.fields.map(f => [f.key, f]))
    const changed = Object.entries(fields).filter(
        ([key, value]) => !(Object.hasOwn(stored, key) && isSame(stored[key], value))
    )
    // A value that stays after a change of the form of a record follows the kind that another form gives it
    const others = changed.some(([key]) => !ownFields.has(key)) ? await siblings() : []
    const otherField = (key: string) => others.flatMap(form => form.fields).find(f => f.key === key)
    return changed.map(([key, value]) => ({
        key,
        value,
        stored: own(stored, key),
        field: ownFields.get(key) ?? otherField(key),
        isOwnField: ownFields.has(key),
    }))
}

function changeProblem({ key, value, stored, field, isOwnField }: Change, state: FormState) {
    if (field === undefined) return `Unknown field ${key}`
    if (field.kind === 'builtin') return `${key} is a built-in field and is not stored here`
    // A rule can replace the options of a select
    const options = isOwnField ? state.fields[key]?.options : undefined
    const checked = field.kind === 'select' && options !== undefined ? { ...field, options } : field
    return valueProblem(checked, value, stored)
}

/**
 * The text of a column has a length that the database can refuse with a message for no person. So the form says it
 * first. A stored value that stays is not checked.
 */
function limitProblems({ host, definition, record, old }: CheckInput) {
    return definition.fields.flatMap(f => {
        if (f.kind !== 'builtin') return []
        const b = findBuiltin(host, f.key)
        if (b?.kind !== 'text' || b.storage !== 'column' || b.maxLength === undefined) return []
        const value = record[f.key] ?? null
        if (value === null || (old !== null && isSame(old[f.key] ?? null, value))) return []
        const problem = textProblem({ kind: 'text', label: f.label, maxLength: b.maxLength }, value)
        return problem === null ? [] : [[f.key, problem] as const]
    })
}

/** Only a built-in of a column has its value in the write. */
const isInColumn = (b: FormHostBuiltin | undefined) =>
    b !== undefined && b.storage === 'column' && !b.collaborative && b.kind !== 'section'

interface Required {
    values: FormValues
    state: FormState
    /** The state of the stored values, and null for a create. */
    before: FormState | null
}

function requiredProblems(input: CheckInput, fields: Row, { values, state, before }: Required) {
    const { host, definition, old } = input
    const stored = old === null ? {} : (fieldsOf(host, old) ?? {})
    return definition.fields.flatMap(f => {
        if (!state.fields[f.key]?.required) return []
        const isBuiltin = f.kind === 'builtin'
        if (isBuiltin && !isInColumn(findBuiltin(host, f.key))) return []
        // The text of an editor room is in the room, and can be empty here
        if ('collaborative' in f && f.collaborative) return []
        const now = isBuiltin ? values[f.key] : own(fields, f.key)
        if (!isEmpty(now)) return []
        const was = isBuiltin ? old?.[f.key] : own(stored, f.key)
        // An update leaves empty a field that was already required and empty: the form changed after the create
        if (before?.fields[f.key]?.required && isEmpty(was)) return []
        const column = isBuiltin ? f.key : `${host.fieldsColumn}.${f.key}`
        return [[column, `${f.label} is required`] as const]
    })
}

function peopleOf(host: FormHostDef, changes: Change[]): People[] {
    return changes.flatMap(({ key, value, stored, field }) => {
        if (field?.kind !== 'user') return []
        const known = new Set<unknown>([stored].flat())
        const ids = [value]
            .flat()
            .filter((id): id is string => typeof id === 'string' && id !== '' && !known.has(id))
        return ids.length === 0
            ? []
            : [{ key: `${host.fieldsColumn}.${key}`, label: field.label, ids }]
    })
}

// The condition of a rule compares with a literal only, and a formula reads only values of the record. So no check
// reads the day or the user: only the defaults and `set_value` do, and they are of the app.
const NO_CONTEXT = { today: '', userId: '' }

/**
 * The computed values and the problems of a write. `record` is the whole record after the write. A value that the write
 * leaves as `old` has it is not checked again.
 */
export async function checkHostRecord(input: CheckInput): Promise<Checked> {
    const { host, definition, record, old } = input
    const fields = fieldsOf(host, record)
    if (fields === null) {
        const errors = { [host.fieldsColumn]: 'Custom fields must be an object' }
        return { record: { ...record }, errors, people: [] }
    }
    const values = applyComputed(definition, host, recordValues(host, definition, record))
    const checked = withComputed(host, definition, record, values)
    const next = fieldsOf(host, checked) ?? {}
    const changes = await changesOf(input, next)
    const state = evaluate(definition, values, NO_CONTEXT)
    const before =
        old === null ? null : evaluate(definition, recordValues(host, definition, old), NO_CONTEXT)
    const found = [
        ...changes.flatMap(change => {
            const problem = changeProblem(change, state)
            return problem === null
                ? []
                : [[`${host.fieldsColumn}.${change.key}`, problem] as const]
        }),
        ...limitProblems({ ...input, record: checked }),
        ...requiredProblems(input, next, { values, state, before }),
    ]
    const errors: Record<string, string> = {}
    // The first problem of a key is the most exact one
    for (const [key, problem] of found) errors[key] ??= problem
    return { record: checked, errors, people: peopleOf(host, changes) }
}

/**
 * The problem of one row of a table built-in, or null. The rows are in a collection of the host, which core does not
 * see, so the hooks of the package call this. The cell `kind` of the row picks its kind.
 */
export function hostRowProblem(host: FormHostDef, table: string, row: Row): string | null {
    const builtin = findBuiltin(host, table)
    if (builtin?.columns === undefined) throw new Error(`${table} is no table of ${host.key}`)
    let columns: readonly TableColumn[] = builtin.columns
    let requiredHere = new Set<string>()
    if (builtin.rowKinds !== undefined) {
        const kind = builtin.rowKinds.find(k => k.key === row.kind)
        if (kind === undefined) return `${builtin.label}: unknown row kind ${shown(row.kind ?? '')}`
        const byKey = new Map(columns.map(c => [c.key, c]))
        columns = kind.columns.flatMap(key => byKey.get(key) ?? [])
        requiredHere = new Set(kind.required)
    }
    const missing = columns.find(
        column =>
            (column.required || requiredHere.has(column.key)) &&
            !isNeverRequired(column) &&
            isBlank(own(row, column.key))
    )
    return missing === undefined ? null : `${missing.label} is required`
}
