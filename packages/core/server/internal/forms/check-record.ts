// The checks and the computed values of a record of a form host. No `ferrobase:server` here: the hooks of a package
// and the public routes call these functions with what they have.
import { isSame } from '@tinycld/core/server/internal/audit/diff'
import { computeValues } from '@tinycld/core/shared/internal/lib/forms/compute'
import { notInFormText, shown } from '@tinycld/core/shared/internal/lib/forms/messages'
import { recordSizeProblem } from '@tinycld/core/shared/internal/lib/forms/record-size'
import { PROBLEM_BY_KIND, textProblem } from '@tinycld/core/shared/internal/lib/forms/value-problem'
import type {
    CustomField,
    FormDefinition,
    FormField,
    TableColumn,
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

type Siblings = Iterable<FormDefinition | null> | AsyncIterable<FormDefinition | null>

export interface CheckInput {
    host: FormHostDef
    /** The form of the record. */
    definition: FormDefinition
    /** The other forms of the host, with null for one that cannot be read. */
    siblings: () => Siblings | Promise<Siblings>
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
    /** The column of the custom fields has the limits of `record-size.ts`. The answers of a visitor have their own. */
    hasSizeLimit?: boolean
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
    /** The custom keys that keep their stored value, because the form does not have them and the write left them out. */
    missing: string[]
    /** The key of the one error of `errors`, when a client changes a value that the form of the record does not have. */
    notInForm?: string
}

const UNREADABLE = 'The form of this record cannot be read.'

// Of the whole record, for all its person fields together. The person check is one query, whose `_in` takes 100 values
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

/**
 * Reads the other forms one at a time, and only until one has the key. It keeps the fields of the keys of `wanted`
 * only, because the forms of a host can be many and large. Only a write of server code asks.
 */
function otherForms(siblings: CheckInput['siblings'], wanted: ReadonlySet<string>): Lookup {
    async function* each() {
        yield* await siblings()
    }
    const forms = each()
    const found = new Map<string, FormField[]>()
    let hasUnreadable = false

    function keep(form: FormDefinition | null) {
        if (form === null) {
            hasUnreadable = true
            return
        }
        for (const f of form.fields) {
            if (wanted.has(f.key)) found.set(f.key, [...(found.get(f.key) ?? []), f])
        }
    }

    return async key => {
        while (!found.has(key)) {
            const next = await forms.next()
            if (next.done) break
            keep(next.value)
        }
        const fields = found.get(key) ?? []
        return { fields, isUnreadable: fields.length === 0 && hasUnreadable }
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

interface ClientWrite {
    fields: Row
    /** The stored keys that the form does not have and that the write leaves out. */
    missing: string[]
    /** A key that the write changes, and that the form of the record does not have. */
    refused?: string
}

/**
 * The custom values that a write of a client stores. A client writes only the keys of the form of the record. A stored
 * key that the form does not have keeps its value when the write leaves it out. A write that changes one, or has a new
 * one, is refused: an admin can have removed the field, or another person can have changed the form of the record, and
 * the person must not believe that the value was saved. So no other form is read, however many and large they are.
 *
 * A client also cannot write a value of the server, of the form of the record or of its form before the write: its copy
 * of a text can be older than the room, so it is no change of the person. A new record has the text of the client for a
 * room of its own form.
 */
function clientFields(input: CheckInput, custom: Custom): ClientWrite {
    const { definition, client } = input
    const { stored, fields, changed } = custom
    if (client === null) return { fields, missing: [] }
    const inForm = new Set(definition.fields.map(f => f.key))
    const ofServer = new Set<string>()
    if (input.old !== null) {
        for (const form of [client.oldForm, definition]) {
            for (const f of form?.fields ?? []) if (isOfServer(f)) ofServer.add(f.key)
        }
    }
    const refused = Object.keys(fields).find(
        key => !inForm.has(key) && !ofServer.has(key) && changed.isNew(fields, key)
    )
    const missing = Object.keys(stored).filter(
        key => !inForm.has(key) && !Object.hasOwn(fields, key)
    )
    const kept = keepStored(fields, stored, [...ofServer, ...missing], changed)
    return { fields: kept, missing, refused }
}

/** The size of what the write stores. Before the other checks, which have no time for a larger record. */
function sizeErrors(input: CheckInput, fields: Row, stored: Row): Record<string, string> | null {
    const { host, definition, old } = input
    if (!input.hasSizeLimit) return null
    const problem = recordSizeProblem({ definition, fields, stored: old === null ? null : stored })
    if (problem === null) return null
    const { isShown, key, message } = problem
    return { [isShown ? `${host.fieldsColumn}.${key}` : host.formColumn]: message }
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

/** A cell that a required column refuses. */
const isBlank = (value: unknown) =>
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')

const isNeverRequired = (column: TableColumn) =>
    column.hidden || column.kind === 'toggle' || column.kind === 'computed'

const rowsOf = (rows: unknown) => (Array.isArray(rows) ? rows : []).filter(isObject)

/** The stored rows by their id, and the ids that more than one of them has. */
function storedRows(rows: unknown) {
    const byId = new Map<string, Row>()
    const repeated = new Set<string>()
    for (const row of rowsOf(rows)) {
        if (typeof row.id !== 'string') continue
        if (byId.has(row.id)) repeated.add(row.id)
        byId.set(row.id, row)
    }
    return { byId, repeated }
}

interface Columns {
    byKey: ReadonlyMap<string, TableColumn>
    required: readonly TableColumn[]
}

// The two loops over the rows run for thousands of rows in a hook, so they make no list and no function for a row
function rowProblem(
    label: string,
    { byKey, required }: Columns,
    row: Row,
    old: Row | undefined
): string | null {
    // Most rows of a write are as they were
    if (old !== undefined && isSame(old, row)) return null
    for (const key in row) {
        if (key === 'id') continue
        const cell = row[key]
        if (old !== undefined && Object.hasOwn(old, key) && isSame(old[key], cell)) continue
        const column = byKey.get(key)
        if (column === undefined) return `${label} has an unknown column ${key}`
        if (column.kind === 'computed' || cell === null) continue
        const problem = PROBLEM_BY_KIND[column.kind](column, cell)
        if (problem !== null) return `${label}: ${problem}`
    }
    for (const column of required) {
        const { key } = column
        const isUnchanged =
            old !== undefined &&
            (Object.hasOwn(old, key)
                ? Object.hasOwn(row, key) && isSame(old[key], row[key])
                : !Object.hasOwn(row, key))
        if (!isUnchanged && isBlank(own(row, key))) return `${label}: ${column.label} is required`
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
    const before = storedRows(stored)
    const checked: Columns = {
        byKey: new Map(columns.map(c => [c.key, c])),
        required: columns.filter(c => c.required && !isNeverRequired(c)),
    }
    const seen = new Set<string>()
    let isRepeated = false
    for (const row of value) {
        if (!isObject(row)) return `${label} has a bad row`
        const { id } = row
        if (typeof id !== 'string' || id === '') return `${label} has a row without an id`
        const problem = rowProblem(label, checked, row, before.byId.get(id))
        if (problem !== null) return problem
        if (seen.has(id) && !before.repeated.has(id)) isRepeated = true
        seen.add(id)
    }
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
async function changesOf(input: CheckInput, custom: Custom): Promise<Change[]> {
    const { definition, client } = input
    const { stored, fields, lookup, changed } = custom
    const ownFields = new Map(definition.fields.map(f => [f.key, f]))
    const changes: Change[] = []
    for (const [key, value] of Object.entries(fields)) {
        if (!changed.isNew(fields, key)) continue
        const ownField = ownFields.get(key)
        // A value that stays after a change of the form of a record follows the kind that another form gives it
        const others = ownField === undefined && client === null ? await lookup(key) : undefined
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

const isPersonId = (id: unknown): id is string => typeof id === 'string' && id !== ''

/** The persons that a change of a person field adds. */
function addedToField(value: unknown, stored: unknown): string[] {
    const known = new Set<unknown>([stored].flat())
    return [...new Set([value].flat())].filter(isPersonId).filter(id => !known.has(id))
}

/**
 * The persons of the new and the changed cells of the person columns. A cell that did not change is not checked again, so
 * a person who left does not stop a save.
 */
function addedToCells(columns: readonly TableColumn[], value: unknown, stored: unknown) {
    const keys = columns.filter(c => c.kind === 'user').map(c => c.key)
    if (keys.length === 0) return []
    const before = storedRows(stored).byId
    const ids = new Set<string>()
    for (const row of rowsOf(value)) {
        const old = typeof row.id === 'string' ? before.get(row.id) : undefined
        for (const key of keys) {
            const id = own(row, key)
            if (isPersonId(id) && (old === undefined || own(old, key) !== id)) ids.add(id)
        }
    }
    return [...ids]
}

function addedPeople({ field, value, stored }: Change): string[] {
    if (field?.kind === 'user') return addedToField(value, stored)
    return field?.kind === 'table' ? addedToCells(field.columns, value, stored) : []
}

/** The persons that the write adds, each id one time, and a problem when they are too many. */
function peopleOf(host: FormHostDef, changes: Change[]) {
    const people: People[] = []
    const problems: (readonly [string, string])[] = []
    const all = new Set<string>()
    for (const change of changes) {
        const ids = addedPeople(change)
        const { key, field } = change
        if (field === undefined || ids.length === 0) continue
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
    const refusal = (errors: Record<string, string>): Checked => ({
        record: { ...record },
        errors,
        isUnreadable: false,
        people: [],
        missing: [],
    })
    if (fields === null) return refusal({ [host.fieldsColumn]: 'Custom fields must be an object' })
    const stored = old === null ? {} : (fieldsOf(host, old) ?? {})
    const custom = {
        stored,
        fields,
        lookup: otherForms(input.siblings, new Set(Object.keys({ ...stored, ...fields }))),
        changed: changeTest(stored),
    }
    const { fields: sent, missing, refused } = clientFields(input, custom)
    if (refused !== undefined) {
        // The app puts its own label in the text: after a change of the form, only the app knows it
        const label = input.client?.oldForm?.fields.find(f => f.key === refused)?.label
        const errors = { [`${host.fieldsColumn}.${refused}`]: notInFormText(label ?? refused) }
        return { ...refusal(errors), notInForm: refused }
    }
    const written = withFields(host, record, fields, sent)
    const tooLarge = sizeErrors(input, sent, stored)
    if (tooLarge !== null) return refusal(tooLarge)
    const { record: checked, values } = computeRecord(input, written, custom)
    const next = fieldsOf(host, checked) ?? {}
    // The computed cells of a table are in the column too. A write that leaves the column alone is not refused for them
    const isAsStored = next === sent || isSame(stored, sent)
    const grown = isAsStored ? null : sizeErrors(input, next, stored)
    if (grown !== null) return refusal(grown)
    const changes = await changesOf(input, { ...custom, fields: next })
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
    return { record: checked, errors, isUnreadable, people: persons.people, missing }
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
