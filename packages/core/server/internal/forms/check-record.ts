// The checks and the computed values of a record of a form host. No `ferrobase:server` here: the hooks of a package
// and the public routes call these functions with what they have.
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { computeValues } from '@tinycld/core/shared/internal/lib/forms/compute'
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
    /** The form of the record. */
    definition: FormDefinition
    /** The other forms of the host, with null for one that cannot be read. */
    siblings: () => Promise<(FormDefinition | null)[]>
    record: Row
    /** The stored record, and null for a create. */
    old: Row | null
    /**
     * For the write of a client: `oldForm` is the form of `old`, and null for a create. Null says that server code
     * writes, which may set each value. It is required so that no caller gets that trust by an omission.
     * A computed built-in column over rows stays as the caller gives it, also for a client: a caller that stores with
     * full authority must not copy such a column from the input of a visitor.
     */
    client: { oldForm: FormDefinition | null } | null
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
    /** A form that cannot be read can have a key of the write, so `errors` has no better message for it. */
    isUnreadable: boolean
    people: People[]
}

const UNREADABLE = 'The form of this record cannot be read.'

// The person check is one query, and the hooks of a record have 100 ms
const MAX_NEW_PEOPLE = 100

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
function recordValues(host: FormHostDef, def: FormDefinition, record: Row): FormValues {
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
    const incoming = fieldsOf(host, record) ?? {}
    const fields = { ...incoming }
    const out = { ...record }
    let isChanged = false
    for (const f of def.fields) {
        const value = values[f.key]
        if (value === undefined) continue
        if (f.kind === 'computed' || f.kind === 'table') {
            const isAbsent = value === null && !Object.hasOwn(incoming, f.key)
            if (isAbsent || isSame(own(incoming, f.key), value)) continue
            fields[f.key] = value
            isChanged = true
        } else if (f.kind === 'builtin' && findBuiltin(host, f.key)?.kind === 'computed') {
            out[f.key] = value
        }
    }
    if (isChanged) out[host.fieldsColumn] = fields
    return out
}

/** What the other forms of the host have for a key that the form of the record does not have. */
interface Others {
    fields: FormField[]
    /** No form that can be read has the key, and one cannot be read. */
    isUnreadable: boolean
}

type Lookup = (key: string) => Promise<Others>

function otherForms(siblings: CheckInput['siblings']): Lookup {
    let read: ReturnType<CheckInput['siblings']> | undefined
    return async key => {
        read ??= siblings()
        const forms = await read
        const fields = forms.flatMap(form => form?.fields.filter(f => f.key === key) ?? [])
        return { fields, isUnreadable: fields.length === 0 && forms.includes(null) }
    }
}

/** Says if the write changes the custom value of a key. Each key is compared one time. */
function changeTest(stored: Row) {
    const known = new Map<string, boolean>()
    return {
        isNew(fields: Row, key: string) {
            const found =
                known.get(key) ??
                !(Object.hasOwn(stored, key) && isSame(stored[key], own(fields, key)))
            known.set(key, found)
            return found
        },
        forget: (key: string) => known.delete(key),
    }
}

type ChangeTest = ReturnType<typeof changeTest>

/** The server computes a computed value, and an editor room writes a collaborative text. */
const isOfServer = (field: FormField) =>
    field.kind === 'computed' || ('collaborative' in field && field.collaborative === true)

interface Custom {
    stored: Row
    /** The custom values of the write. */
    fields: Row
    lookup: Lookup
    changed: ChangeTest
}

/**
 * The custom values that a write of a client stores. A client cannot write a value of the server: of the form of the
 * record, of its form before the write, or, for a key that the form does not have, of another form. Its copy of a text
 * can be older than the room. The column is written as a whole, and a client can leave out a key that its form does not
 * have, so such a key keeps its stored value. A new record has the text of the client for a room of its own form.
 */
async function clientFields(input: CheckInput, custom: Custom): Promise<Row> {
    const { definition, client } = input
    const { stored, fields, lookup, changed } = custom
    if (client === null) return fields
    const inForm = new Set(definition.fields.map(f => f.key))
    const kept = new Set<string>()
    if (input.old !== null) {
        for (const form of [client.oldForm, definition]) {
            for (const f of form?.fields ?? []) if (isOfServer(f)) kept.add(f.key)
        }
    }
    for (const key of Object.keys(stored)) {
        if (!inForm.has(key) && !Object.hasOwn(fields, key)) kept.add(key)
    }
    for (const key of Object.keys(fields)) {
        if (inForm.has(key) || kept.has(key) || !changed.isNew(fields, key)) continue
        if ((await lookup(key)).fields.some(isOfServer)) kept.add(key)
    }
    return keepStored(fields, stored, kept, changed)
}

/** `fields` with the stored value of each key of `keys`; `fields` itself when that changes nothing. */
function keepStored(fields: Row, stored: Row, keys: Iterable<string>, changed: ChangeTest) {
    const out = { ...fields }
    let isChanged = false
    for (const key of keys) {
        const hasStored = Object.hasOwn(stored, key)
        if (hasStored === Object.hasOwn(out, key) && own(stored, key) === own(out, key)) continue
        if (hasStored) out[key] = stored[key]
        else delete out[key]
        changed.forget(key)
        isChanged = true
    }
    return isChanged ? out : fields
}

const withFields = (host: FormHostDef, record: Row, before: Row, fields: Row) =>
    fields === before ? record : { ...record, [host.fieldsColumn]: fields }

/**
 * The record with its computed values, and the values that the rules read. A computed value that reads the rows of a
 * table of the host is of the code of the package, because the write of a client does not have the rows. For a column,
 * a field write rule of the package refuses a client, so the value of the write stays: a hook can write it in the write
 * of a user. A field rule cannot name a key of the JSON column, so a custom key keeps its stored value here.
 */
function computeRecord(input: CheckInput, record: Row, custom: Custom) {
    const { host, definition, old, client } = input
    const { values, skipped } = computeValues(
        definition,
        host,
        recordValues(host, definition, record)
    )
    if (skipped.size === 0) {
        return { record: withComputed(host, definition, record, values), values }
    }
    const out = { ...record }
    const keys: string[] = []
    for (const f of definition.fields) {
        if (!skipped.has(f.key)) continue
        if (f.kind !== 'builtin') keys.push(f.key)
        else if (old === null) {
            // A computed value is a number, so a new record starts at 0
            out[f.key] ??= 0
            values[f.key] = out[f.key]
        }
    }
    if (client === null) return { record: withComputed(host, definition, out, values), values }
    const fields = fieldsOf(host, out) ?? {}
    const kept = keepStored(fields, custom.stored, keys, custom.changed)
    for (const key of keys) values[key] = own(kept, key) ?? null
    const next = withFields(host, out, fields, kept)
    return { record: withComputed(host, definition, next, values), values }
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

const rowsOf = (rows: unknown) => (Array.isArray(rows) ? rows : []).filter(isObject)

const rowsById = (rows: unknown) =>
    new Map(
        rowsOf(rows).flatMap(row => (typeof row.id === 'string' ? [[row.id, row] as const] : []))
    )

/** The ids that more than one row has. */
function repeatedIds(rows: unknown) {
    const seen = new Set<unknown>()
    const repeated = new Set<unknown>()
    for (const { id } of rowsOf(rows)) {
        if (seen.has(id)) repeated.add(id)
        seen.add(id)
    }
    return repeated
}

function rowProblem(
    label: string,
    columns: readonly TableColumn[],
    row: Row,
    old: Row | undefined
): string | null {
    const same = new Set(
        Object.keys(row).filter(
            key => old !== undefined && Object.hasOwn(old, key) && isSame(old[key], row[key])
        )
    )
    const isUnchanged = (key: string) =>
        same.has(key) || (old !== undefined && !Object.hasOwn(old, key) && !Object.hasOwn(row, key))
    for (const [key, cell] of Object.entries(row)) {
        if (key === 'id' || isUnchanged(key)) continue
        const column = columns.find(c => c.key === key)
        if (column === undefined) return `${label} has an unknown column ${key}`
        if (column.kind === 'computed' || cell === null) continue
        const problem = PROBLEM_BY_KIND[column.kind](column, cell)
        if (problem !== null) return `${label}: ${problem}`
    }
    for (const column of columns) {
        if (!column.required || isNeverRequired(column) || isUnchanged(column.key)) continue
        if (isBlank(own(row, column.key))) return `${label}: ${column.label} is required`
    }
    return null
}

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
    const storedRows = rowsById(stored)
    for (const row of value) {
        if (!isObject(row)) return `${label} has a bad row`
        const { id } = row
        if (typeof id !== 'string' || id === '') return `${label} has a row without an id`
        const problem = rowProblem(label, columns, row, storedRows.get(id))
        if (problem !== null) return problem
    }
    const before = repeatedIds(stored)
    const isRepeated = [...repeatedIds(value)].some(id => !before.has(id))
    return isRepeated ? `${label} has two rows with the same id` : null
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
    isUnreadable: boolean
}

/** A value that the write leaves as it was is not checked: an edit of the form never blocks an old record. */
async function changesOf(definition: FormDefinition, custom: Custom): Promise<Change[]> {
    const { stored, fields, lookup, changed } = custom
    const ownFields = new Map(definition.fields.map(f => [f.key, f]))
    const changes: Change[] = []
    for (const [key, value] of Object.entries(fields)) {
        if (!changed.isNew(fields, key)) continue
        const ownField = ownFields.get(key)
        // A value that stays after a change of the form of a record follows the kind that another form gives it
        const others = ownField === undefined ? await lookup(key) : undefined
        changes.push({
            key,
            value,
            stored: own(stored, key),
            field: ownField ?? others?.fields[0],
            isOwnField: ownField !== undefined,
            isUnreadable: others?.isUnreadable ?? false,
        })
    }
    return changes
}

function changeProblem(change: Change, state: FormState) {
    const { key, value, stored, field, isOwnField } = change
    if (change.isUnreadable) return UNREADABLE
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
    stored: Row
}

function requiredProblems(input: CheckInput, fields: Row, { values, state, stored }: Required) {
    const { host, definition, old } = input
    // The state of the stored values, which most writes do not need
    let before: FormState | undefined
    const wasRequired = (key: string, record: Row) => {
        before ??= evaluate(definition, recordValues(host, definition, record), NO_CONTEXT)
        return before.fields[key]?.required
    }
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
        if (old !== null && isEmpty(was) && wasRequired(f.key, old)) return []
        const column = isBuiltin ? f.key : `${host.fieldsColumn}.${f.key}`
        return [[column, `${f.label} is required`] as const]
    })
}

/** The persons that the write adds, each id one time, and a problem when they are too many. */
function peopleOf(host: FormHostDef, changes: Change[]) {
    const people: People[] = []
    const problems: (readonly [string, string])[] = []
    const all = new Set<string>()
    for (const { key, value, stored, field } of changes) {
        if (field?.kind !== 'user') continue
        const known = new Set<unknown>([stored].flat())
        const ids = [...new Set([value].flat())].filter(
            (id): id is string => typeof id === 'string' && id !== '' && !known.has(id)
        )
        if (ids.length === 0) continue
        const column = `${host.fieldsColumn}.${key}`
        for (const id of ids) all.add(id)
        if (all.size > MAX_NEW_PEOPLE) {
            const problem = `${field.label}: one save can add at most ${MAX_NEW_PEOPLE} persons`
            problems.push([column, problem])
        }
        people.push({ key: column, label: field.label, ids })
    }
    return { people, problems }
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
        return { record: { ...record }, errors, isUnreadable: false, people: [] }
    }
    const stored = old === null ? {} : (fieldsOf(host, old) ?? {})
    const custom = {
        stored,
        fields,
        lookup: otherForms(input.siblings),
        changed: changeTest(stored),
    }
    const written = withFields(host, record, fields, await clientFields(input, custom))
    const { record: checked, values } = computeRecord(input, written, custom)
    const next = fieldsOf(host, checked) ?? {}
    const changes = await changesOf(definition, { ...custom, fields: next })
    const state = evaluate(definition, values, NO_CONTEXT)
    const persons = peopleOf(host, changes)
    const found = [
        ...changes.flatMap(change => {
            const problem = changeProblem(change, state)
            return problem === null
                ? []
                : [[`${host.fieldsColumn}.${change.key}`, problem] as const]
        }),
        ...persons.problems,
        ...limitProblems({ ...input, record: checked }),
        ...requiredProblems(input, next, { values, state, stored }),
    ]
    const errors: Record<string, string> = {}
    // The first problem of a key is the most exact one
    for (const [key, problem] of found) errors[key] ??= problem
    const isUnreadable = changes.some(change => change.isUnreadable)
    return { record: checked, errors, isUnreadable, people: persons.people }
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
