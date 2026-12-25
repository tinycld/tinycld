// What a submission of a web form says, as texts. The answers are the ones that the visitor sent: the fields of the form
// can have another kind, other choices or be gone since then, and each answer must still show.
import { fromDateString } from '@tinycld/core/shared/lib/dates'
import { formatDate, formatDateTime } from '@tinycld/core/shared/lib/format-utils'
import {
    DATE_RE,
    type FormDefinition,
    type FormField,
} from '@tinycld/core/shared/lib/forms/definition'

export interface Cell {
    key: string
    label: string
    text: string
}

/** The rows of a table or the items of a checklist. A row is made into texts only when the screen shows it. */
export interface AnswerRows {
    count: number
    cellsAt: (index: number) => Cell[]
}

export interface Answer {
    key: string
    label: string
    text: string
    rows?: AnswerRows
}

type Column = Extract<FormField, { kind: 'table' }>['columns'][number]
type Item = Record<string, unknown>

const EMPTY = '—'

const isItem = (value: unknown): value is Item =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

/** A key such as `constructor` is also the name of a member of each object, which is no answer. */
const own = <T>(values: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.hasOwn(values, key) ? values[key] : undefined

const ITEM_KEYS: ReadonlySet<string> = new Set(['id', 'text', 'done'])

/** An item of a checklist has no other key. A row with one more column would else show without it. */
const isDone = (item: unknown) =>
    isItem(item) &&
    typeof item.done === 'boolean' &&
    typeof item.text === 'string' &&
    Object.keys(item).every(key => ITEM_KEYS.has(key))

/** A day, or a day and a time of day with no zone, in the words of the device. */
function dateText(value: string): string {
    // `Date` takes 31 February for a day of March, so the day is checked alone
    const day = DATE_RE.test(value) ? fromDateString(value.slice(0, 10)) : null
    if (day === null) return value
    if (value.length === 10) return formatDate(day.getTime())
    const at = new Date(value).getTime()
    return Number.isNaN(at) ? value : formatDateTime(at)
}

function optionLabel(field: FormField | Column, value: unknown): string {
    if (field.kind !== 'select') return String(value)
    return field.options.find(option => option.value === value)?.label ?? String(value)
}

function valueText(field: FormField | Column | undefined, value: unknown): string {
    if (typeof value === 'boolean') return value ? 'Yes' : 'No'
    if (typeof value === 'object') return JSON.stringify(value)
    if (field?.kind === 'date') return dateText(String(value))
    return field ? optionLabel(field, value) : String(value)
}

function answerText(field: FormField | Column | undefined, value: unknown): string {
    if (value === undefined || value === null || value === '') return ''
    if (Array.isArray(value)) return value.map(one => valueText(field, one)).join(', ')
    return valueText(field, value)
}

const cellOf = (key: string, label: string, column: Column | undefined, value: unknown): Cell => ({
    key,
    label,
    text: answerText(column, value) || EMPTY,
})

/** The cells of the columns that the table has, and then the ones of columns that are gone, by their keys. */
function tableCells(columns: Column[], item: Item): Cell[] {
    const known = new Set(columns.map(column => column.key))
    const current = columns.map(column =>
        cellOf(column.key, column.label, column, own(item, column.key))
    )
    const gone = Object.keys(item)
        .filter(key => key !== 'id' && !known.has(key))
        .map(key => cellOf(key, key, undefined, item[key]))
    return [...current, ...gone]
}

const itemCells = (item: Item): Cell[] => [
    { key: 'item', label: item.done ? 'Done' : 'Not done', text: String(item.text) || EMPTY },
]

/**
 * A checklist and the rows of a table are both a list of objects. A field that is gone says no kind, and the key of a
 * removed table can be the key of a new checklist, so the items say what they are.
 */
const isChecklist = (field: FormField | undefined, items: unknown[]) =>
    field?.kind !== 'table' && items.every(isDone)

function rowsOf(field: FormField | undefined, value: unknown): AnswerRows | undefined {
    if (!Array.isArray(value) || value.length === 0 || !value.every(isItem)) return undefined
    const columns = field?.kind === 'table' ? field.columns : []
    const isList = isChecklist(field, value)
    return {
        count: value.length,
        cellsAt: index => (isList ? itemCells(value[index]) : tableCells(columns, value[index])),
    }
}

function countText(isList: boolean, count: number) {
    const word = isList ? 'item' : 'row'
    return `${count} ${word}${count === 1 ? '' : 's'}`
}

function answerOf(
    key: string,
    label: string,
    field: FormField | undefined,
    value: unknown
): Answer {
    const rows = rowsOf(field, value)
    if (rows === undefined) return { key, label, text: answerText(field, value) }
    const isList = isChecklist(field, value as unknown[])
    return { key, label, text: countText(isList, rows.count), rows }
}

function answersByKey(answers: unknown): Record<string, unknown> {
    if (!answers || typeof answers !== 'object') return {}
    return answers as Record<string, unknown>
}

/** A file field names its files here. They show in their own list, with a download, and an id says nothing. */
function namesOnlyFiles(value: unknown, fileIds: ReadonlySet<string>) {
    const named = [value].flat()
    return named.length > 0 && named.every(one => typeof one === 'string' && fileIds.has(one))
}

/** A built-in and a file field show only with an answer of their own. */
function isShown(field: FormField, value: unknown, fileIds: ReadonlySet<string>) {
    if (value === undefined) return field.kind !== 'file' && field.kind !== 'builtin'
    if (field.kind === 'file' && [value].flat().length === 0) return false
    // A field that asked for something else before can be a file field now, and the other way round
    return !namesOnlyFiles(value, fileIds)
}

/** The answers to the fields that the form has, in its order. */
export function answersOf(
    definition: FormDefinition,
    answers: unknown,
    fileIds: ReadonlySet<string>
): Answer[] {
    const byKey = answersByKey(answers)
    return definition.fields
        .filter(field => isShown(field, own(byKey, field.key), fileIds))
        .map(field => answerOf(field.key, field.label, field, own(byKey, field.key)))
}

/** The answers to fields that the form no longer has. Only the key says what each one was. */
export function removedAnswersOf(
    definition: FormDefinition,
    answers: unknown,
    fileIds: ReadonlySet<string>
): Answer[] {
    const known = new Set(definition.fields.map(field => field.key))
    return Object.entries(answersByKey(answers))
        .filter(([key, value]) => !known.has(key) && !namesOnlyFiles(value, fileIds))
        .map(([key, value]) => answerOf(key, key, undefined, value))
}

/** The fields whose texts the list asks for. The server takes at most this many. */
const PREVIEW_KEYS = 20

export const previewKeysOf = (definition: FormDefinition): string[] =>
    definition.fields
        .filter(field => field.kind === 'text' || field.kind === 'textarea')
        .slice(0, PREVIEW_KEYS)
        .map(field => field.key)

/** The first two text answers, for the row of a submission in the list. */
export function previewOf(definition: FormDefinition, texts: Record<string, string>): string {
    return previewKeysOf(definition)
        .map(key => own(texts, key)?.trim() ?? '')
        .filter(text => text !== '')
        .slice(0, 2)
        .join(' · ')
}
