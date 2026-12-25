import type {
    ReportField,
    ReportSource,
    SourcePart,
} from '@tinycld/core/server/internal/reports/source-types'
import { ID_FIELD, type SourceLink } from '@tinycld/core/shared/internal/reports/definition/sources'
import type { Aggregate } from '@tinycld/core/shared/internal/reports/types'

// What is wrong with a source by itself: it needs no other source and no schema. The build of a package does not check its
// types, so this also finds a type that is not there.

const MEMBER_KEY = /^[A-Za-z][A-Za-z0-9_]*$/
/** `<source key>.<field key>`, with the key of the source and the key of the field. */
const FIELD_NAME = /^([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)\.([A-Za-z][A-Za-z0-9_]*)$/
const TYPES: readonly string[] = [
    'text',
    'number',
    'money',
    'date',
    'datetime',
    'bool',
    'select',
    'relation',
]
const AGGREGATES: readonly Aggregate[] = ['sum', 'avg', 'min', 'max', 'count', 'countDistinct']

export const partsOf = ({ reads }: ReportSource) => ('parts' in reads ? reads.parts : null)

/** The key of the source and the key of the field in a `sameCurrencyAs`. */
export function splitFieldName(name: string) {
    const [, source, field] = FIELD_NAME.exec(name) ?? []
    return source === undefined || field === undefined ? null : { source, field }
}

/** `amount` is a field whose amounts have their currency in the field `key`. */
export const isCurrencyOf = (key: string) => (amount: ReportField) =>
    amount.type === 'money' && amount.currency === key

function* aggregateProblems({ type, aggregates = [] }: ReportField) {
    const isFigure = type === 'number' || type === 'money'
    for (const aggregate of aggregates) {
        if (!AGGREGATES.includes(aggregate)) yield `there is no aggregate "${aggregate}"`
        if (!isFigure && (aggregate === 'sum' || aggregate === 'avg'))
            yield `${aggregate} needs a number or an amount`
    }
}

function* currencyProblems(source: ReportSource, field: ReportField) {
    const { type, currency, sameCurrencyAs } = field
    if (currency && type !== 'money') yield 'only an amount has a currency'
    if (currency && !source.fields.some(({ key, type }) => key === currency && type === 'text'))
        yield `the currency "${currency}" is no text field of this source`
    // The engine never adds amounts when it cannot see that they have one currency
    if (type === 'money' && !currency && !source.currency)
        yield 'an amount needs a currency field, or the source needs `currency`'
    if (sameCurrencyAs === undefined) return
    const name = splitFieldName(sameCurrencyAs)
    if (!source.fields.some(isCurrencyOf(field.key)))
        yield 'no amount has this field as its currency'
    else if (!name) yield `"${sameCurrencyAs}" is not <source key>.<field key>`
    else if (name.source === source.key) yield `"${sameCurrencyAs}" is a field of this source`
}

function* fieldProblems(source: ReportSource, field: ReportField) {
    const { type, options = [] } = field
    if (!field.label) yield 'it needs a label'
    if (!TYPES.includes(type)) yield `there is no type "${type}"`
    if (field.textDay && type !== 'date') yield 'only a date can be a day as text'
    if ((type === 'select') !== options.length > 0) yield 'a select, and only a select, has options'
    if (partsOf(source) && field.column !== undefined) yield 'the parts name its column'
    yield* aggregateProblems(field)
    yield* currencyProblems(source, field)
}

function* linkProblems({ label, target, cardinality, field, backField }: SourceLink) {
    if (!label || !target) yield 'it needs a label and a target'
    if (cardinality === 'toOne') {
        if (!field || backField) yield 'a link to one record has `field` and no `backField`'
    } else if (cardinality === 'toMany') {
        if (!backField || field) yield 'a link to many records has `backField` and no `field`'
    } else yield 'it needs a cardinality'
}

function fits({ type, options = [] }: ReportField, value: unknown): boolean {
    if (type === 'text') return typeof value === 'string'
    if (type === 'select') return options.some(option => option.value === value)
    if (type === 'number') return Number.isFinite(value)
    if (type === 'money') return Number.isSafeInteger(value)
    return type === 'bool' && typeof value === 'boolean'
}

function* partProblems(
    fields: ReadonlyMap<string, ReportField>,
    { columns = {}, values = {} }: SourcePart
) {
    for (const [key, column] of Object.entries(columns)) {
        if (key === ID_FIELD.key || !MEMBER_KEY.test(key)) yield `"${key}" is no key of a part`
        if (!column) yield `"${key}" names no column`
    }
    for (const [key, value] of Object.entries(values)) {
        const field = fields.get(key)
        if (!field) yield `"${key}" is no field of the source`
        else if (Object.hasOwn(columns, key)) yield `"${key}" is a column and a value`
        else if (!fits(field, value))
            yield `the value ${JSON.stringify(value)} does not fit "${key}"`
    }
}

function* unionProblems({ fields, links }: ReportSource, parts: readonly SourcePart[]) {
    if (parts.length < 2) yield 'it needs two or more parts, or one collection'
    const collections = parts.map(({ collection }) => collection)
    for (const collection of new Set(collections)) {
        if (!collection) yield 'each part needs a collection'
        else if (collections.filter(one => one === collection).length > 1)
            yield `"${collection}" is two parts`
    }
    const byKey = new Map(fields.map(field => [field.key, field]))
    for (const part of parts) {
        for (const problem of partProblems(byKey, part))
            yield `part "${part.collection}": ${problem}`
    }
    const hasColumn = (key: string) => parts.some(({ columns = {} }) => Object.hasOwn(columns, key))
    const hasValue = (key: string) => parts.some(({ values = {} }) => Object.hasOwn(values, key))
    for (const { key } of fields) {
        if (!hasColumn(key) && !hasValue(key)) yield `field "${key}": no part has it`
    }
    for (const { key, field } of links) {
        // A link reads a stored column, so a value cannot give it
        if (field && !hasColumn(field)) yield `link "${key}": no part has a column for "${field}"`
    }
}

function* aliasProblems({ aliases = {} }: ReportSource, keys: ReadonlySet<string>) {
    for (const [from, to] of Object.entries(aliases)) {
        if (keys.has(from)) yield `the old name "${from}" is still a key`
        if (!keys.has(to)) yield `the old name "${from}" names "${to}", which is no key`
    }
}

export function* formProblems(source: ReportSource) {
    const { reads, fields, links, slowRule } = source
    if (!source.label) yield 'the source needs a label'
    if (!partsOf(source) && !('collection' in reads && reads.collection))
        yield 'the source needs a collection'
    if (slowRule !== undefined && !slowRule.trim()) yield '`slowRule` needs a reason'
    const keys = new Set([ID_FIELD.key])
    for (const { key } of [...fields, ...links]) {
        if (key === ID_FIELD.key) yield 'each source has "id", so no field and no link is "id"'
        else if (!MEMBER_KEY.test(key)) yield `"${key}" is no key`
        else if (keys.has(key)) yield `the key "${key}" is there two times`
        keys.add(key)
    }
    for (const field of fields) {
        for (const problem of fieldProblems(source, field)) yield `field "${field.key}": ${problem}`
    }
    for (const link of links) {
        for (const problem of linkProblems(link)) yield `link "${link.key}": ${problem}`
    }
    const parts = partsOf(source)
    if (parts) yield* unionProblems(source, parts)
    yield* aliasProblems(source, keys)
}
