// The choices of a picker of records. Pure functions.

import { memberName } from '@tinycld/core/client/internal/lib/members/use-members'
import type {
    PickerRecord,
    RecordPicker,
    RecordPickers,
} from '@tinycld/core/client/lib/automation/record-pickers'
import { isRecord } from '@tinycld/core/client/lib/errors'

export interface RecordChoice {
    id: string
    name: string
}

const textOf = (value: unknown) => (typeof value === 'string' ? value : '')

/** The collections that core names itself. A package gives its own ones to the slot `core.recordPickers`. */
export const CORE_PICKERS: RecordPickers = {
    'core/labels': { orderBy: 'name', name: ({ name }) => textOf(name) },
    users: {
        orderBy: 'name',
        name: ({ name, email }) => memberName({ name: textOf(name), email: textOf(email) }),
        offers: ({ deleted }) => deleted !== true,
    },
}

/** What the check of a picker reads of the schemas of the packages. */
export type SearchSchemas = Readonly<
    Record<
        string,
        {
            readonly collections: Readonly<
                Record<
                    string,
                    { readonly compiled: { search?: { readonly fields: readonly string[] } } }
                >
            >
        }
    >
>

const isText = (value: unknown) => typeof value === 'string'

const isAbsentOr = (value: unknown, is: (given: unknown) => boolean) =>
    value === undefined || is(value)

const isFunction = (value: unknown) => typeof value === 'function'

function isPicker(value: unknown): value is RecordPicker {
    if (!isRecord(value)) return false
    const { orderBy, name, offers, search, within, detail, useReasons } = value
    return (
        typeof orderBy === 'string' &&
        isFunction(name) &&
        isAbsentOr(offers, isFunction) &&
        isAbsentOr(useReasons, isFunction) &&
        isAbsentOr(detail, isFunction) &&
        isAbsentOr(within, isText) &&
        isAbsentOr(search, isText)
    )
}

/** A search of a field that no index has would throw when the menu opens, so the definition is refused here. */
function isInIndex(schemas: SearchSchemas, address: string, field: string) {
    const [pkg = '', name = ''] = address.split('/')
    return schemas[pkg]?.collections[name]?.compiled.search?.fields.includes(field) ?? false
}

/** The default export of an entry of the slot, or an error that says what is wrong. */
export function checkedPickers(pkg: string, value: unknown, schemas: SearchSchemas): RecordPickers {
    if (!isRecord(value)) throw new Error(`${pkg}: the record pickers are no object`)
    for (const [address, picker] of Object.entries(value)) {
        if (!address.startsWith(`${pkg}/`)) {
            throw new Error(`${pkg}: '${address}' is no collection of this package`)
        }
        if (!isPicker(picker)) throw new Error(`${pkg}: the picker of '${address}' is not correct`)
        if (picker.search !== undefined && !isInIndex(schemas, address, picker.search)) {
            throw new Error(
                `${pkg}: '${picker.search}' is in no search index of the collection '${address}'`
            )
        }
    }
    return value as RecordPickers
}

const COLLATOR = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/** The most choices that the menu shows at one time. */
export const MAX_CHOICES = 50

/** The shortest text that the search of the server takes: one letter starts no word there. */
export const MIN_SEARCHED = 2

/** The records above that the person reads, and the state of their query. */
export interface ParentRecords {
    byId: ReadonlyMap<string, PickerRecord>
    isReady: boolean
    isError: boolean
}

/**
 * The second line of a record, or an empty text. While the record above can still come, or when it did not load, the
 * picker is not asked: it would say that the person cannot read it.
 */
export function detailOf(
    { detail, within = '' }: RecordPicker,
    record: PickerRecord,
    { byId, isReady, isError }: ParentRecords
): string {
    const id = String(record[within] ?? '')
    const isUnknown = id !== '' && !byId.has(id) && (isError || !isReady)
    if (detail === undefined) return ''
    if (isUnknown) return isError ? 'Details did not load' : ''
    return detail(record, byId.get(id))
}

/** The choices whose name has each word of `term`, by name. */
export function choicesOf(
    { name, offers = () => true }: RecordPicker,
    rows: readonly PickerRecord[],
    term: string
): (RecordChoice & { record: PickerRecord })[] {
    const words = term.toLowerCase().split(/\s+/).filter(Boolean)
    return rows
        .filter(row => offers(row))
        .map(record => ({ id: record.id, name: name(record), record }))
        .filter(choice => words.every(word => choice.name.toLowerCase().includes(word)))
        .sort((a, b) => COLLATOR.compare(a.name, b.name))
}
