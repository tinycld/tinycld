// The check of a definition makes a problem for each wrong entry, and the hook of `core/forms` has a small time limit.
// So a definition with more entries than a valid one can have, or with many wrong entries in a list of texts or in a
// formula, is refused before the check reads it
import { keySchema } from '@tinycld/core/shared/internal/lib/forms/key'
import { utf8Size } from '../utf8-size'
import { DEFINITION_MAX_BYTES } from './definition-size'

/**
 * The most entries of one kind that fit into a stored definition: each entry takes at least the bytes of the shortest
 * valid one, as the schema gives it, and a comma.
 */
const most = (shortest: unknown) =>
    Math.floor(DEFINITION_MAX_BYTES / (utf8Size(JSON.stringify(shortest)) + 1))

const condition = { field: 'a', op: 'eq' }
const action = { action: 'show', page: 'a' }
const column = { key: 'a', label: 'a', required: false, hidden: false, kind: 'date' }
const FIELDS = most({
    key: 'a',
    page: 'a',
    label: 'a',
    width: 'full',
    required: false,
    hidden: false,
    kind: 'text',
})

const LIST_LIMITS = {
    pages: most({ key: 'a', title: 'a' }),
    fields: FIELDS,
    columns: most(column),
    options: most({ value: 'a', label: 'a' }),
    rules: most({ key: 'a', match: 'all', when: [condition], actions: [action] }),
    conditions: most(condition),
    actions: most(action),
    // A default is for one field, so there are no more of them than fields
    defaults: FIELDS,
    'required fields': most('a'),
    'file types': most(''),
    values: most(''),
}
type ListKind = keyof typeof LIST_LIMITS

/** More wrong entries than these are not listed one by one: the builder cannot make so many. */
const MAX_WRONG_ENTRIES = 20

type Path = (string | number)[]
export interface Excess {
    path: Path
    message: string
}

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): boolean => typeof value === 'string'
const isKey = (value: unknown) => typeof value === 'string' && keySchema.safeParse(value).success
const isReference = (value: unknown) =>
    isObject(value) && Object.keys(value).length === 1 && isKey(value.var)

/** The number of parts of a formula that are no part of the grammar of `computeExprSchema`. */
function wrongParts(node: unknown): number {
    if (typeof node === 'number') return 0
    if (!isObject(node) || Object.keys(node).length !== 1) return 1
    const [operation = '', operands] = Object.entries(node)[0] ?? []
    if (operation === 'var') return isKey(operands) ? 0 : 1
    if (!Array.isArray(operands)) return 1
    const inAll = (parts: unknown[]) => {
        let wrong = 0
        for (const part of parts) {
            wrong += wrongParts(part)
            if (wrong > MAX_WRONG_ENTRIES) break
        }
        return wrong
    }
    const [first, second] = operands
    const count = operands.length
    switch (operation) {
        case 'add':
        case 'mul':
            return (count < 2 ? 1 : 0) + inAll(operands)
        case 'min':
        case 'max':
            return (count < 1 ? 1 : 0) + inAll(operands)
        case 'sub':
        case 'div':
            return count === 2 ? inAll(operands) : 1
        case 'round':
            return count === 2 ? wrongParts(first) + (typeof second === 'number' ? 0 : 1) : 1
        case 'sumOf':
            return count === 2 && isReference(first) && isKey(second) ? 0 : 1
        case 'count':
            return count === 1 && isReference(first) ? 0 : 1
        default:
            return 1
    }
}

/**
 * The first part of a definition that is too much to read, or null. The entries of one kind are counted over the whole
 * definition: many short lists cost as much as one long list.
 */
export function excessOf(raw: unknown): Excess | null {
    if (!isObject(raw)) return null
    const counts = new Map<ListKind, number>()
    let wrong = 0
    let found: Excess | null = null
    const count = (kind: ListKind, size: number, path: Path) => {
        const total = (counts.get(kind) ?? 0) + size
        counts.set(kind, total)
        if (total > LIST_LIMITS[kind])
            found ??= {
                path,
                message: `The form has too many ${kind}. It can have at most ${LIST_LIMITS[kind]}.`,
            }
    }
    const countWrong = (more: number, path: Path, message: string) => {
        wrong += more
        if (wrong > MAX_WRONG_ENTRIES) found ??= { path, message }
    }
    /** Counts a list, and reads its entries only while the form is within its limits. */
    const list = (
        kind: ListKind,
        value: unknown,
        path: Path,
        read?: (item: unknown, at: Path) => void
    ) => {
        if (!Array.isArray(value)) return
        count(kind, value.length, path)
        if (!read) return
        for (let i = 0; i < value.length && !found; i++) read(value[i], [...path, i])
    }
    const objects = (
        kind: ListKind,
        value: unknown,
        path: Path,
        read: (item: Record<string, unknown>, at: Path) => void
    ) =>
        list(kind, value, path, (item, at) => {
            if (isObject(item)) read(item, at)
        })
    const texts = (kind: ListKind, value: unknown, path: Path, isRight = isText) =>
        list(kind, value, path, item => {
            if (!isRight(item))
                countWrong(1, path, `The list has too many wrong entries for ${kind}.`)
        })
    const formula = (value: unknown, path: Path) => {
        if (value === undefined || found) return
        countWrong(
            wrongParts(value),
            path,
            'The formula has too many wrong parts. A part is a number, {"var":"<field>"} or an operation.'
        )
    }

    list('pages', raw.pages, ['pages'])
    objects('fields', raw.fields, ['fields'], (field, at) => {
        list('options', field.options, [...at, 'options'])
        texts('file types', field.accept, [...at, 'accept'])
        formula(field.expression, [...at, 'expression'])
        objects('columns', field.columns, [...at, 'columns'], (item, columnAt) => {
            list('options', item.options, [...columnAt, 'options'])
            formula(item.expression, [...columnAt, 'expression'])
        })
    })
    objects('rules', raw.rules, ['rules'], (rule, at) => {
        objects('conditions', rule.when, [...at, 'when'], (item, conditionAt) =>
            texts('values', item.value, [...conditionAt, 'value'])
        )
        objects('actions', rule.actions, [...at, 'actions'], (item, actionAt) => {
            list('options', item.options, [...actionAt, 'options'])
            texts('values', item.value, [...actionAt, 'value'])
        })
    })
    if (isObject(raw.defaults)) {
        const entries = Object.entries(raw.defaults)
        count('defaults', entries.length, ['defaults'])
        if (!found) for (const [key, value] of entries) texts('values', value, ['defaults', key])
    }
    if (isObject(raw.submit))
        texts('required fields', raw.submit.required, ['submit', 'required'], isKey)
    return found
}
