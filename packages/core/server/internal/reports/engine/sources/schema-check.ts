import { partsOf } from '@tinycld/core/server/internal/reports/engine/sources/form'
import type {
    FieldInfo,
    SchemaInfo,
} from '@tinycld/core/server/internal/reports/engine/sources/schema-info'
import type { ReportField, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import type { SourceLink } from '@tinycld/core/shared/internal/reports/definition/sources'

// What is wrong with a source against the schemas of the packages. It runs in `pnpm run check`, not on the server.

type Entries = ReadonlyMap<string, ReportSource>

/** The types of the schema that a field of a report can read. */
const READS: Readonly<Record<string, readonly string[]>> = {
    text: ['text'],
    number: ['int', 'real'],
    money: ['int'],
    date: ['date'],
    datetime: ['date'],
    bool: ['bool'],
    select: ['enum', 'text'],
    relation: ['relation'],
}

/** The value of an own key: each object also has `constructor` and others, which are no names of a schema. */
const own = <T>(values: Readonly<Record<string, T>>, key: string): T | undefined =>
    Object.hasOwn(values, key) ? values[key] : undefined

/** The id is a column of each collection, and no schema has it. */
const infoOf = (schema: SchemaInfo, collection: string, column: string): FieldInfo | undefined =>
    column === 'id' ? { type: 'id' } : own(own(schema, collection)?.fields ?? {}, column)

export const collectionsOf = (source: ReportSource) =>
    'parts' in source.reads
        ? source.reads.parts.map(({ collection }) => collection)
        : [source.reads.collection]

/** `read.field` of the server refuses the name of a table, in capitals too. The address of a built-in table is its name. */
function* tableNameProblems(schema: SchemaInfo, collection: string, column: string) {
    if (Object.hasOwn(schema, column.toLowerCase()))
        yield `the server cannot read the column "${column}" of "${collection}", because a table has this name`
}

function* columnProblems(
    schema: SchemaInfo,
    collection: string,
    column: string,
    { type, textDay, options = [] }: ReportField
) {
    const info = infoOf(schema, collection, column)
    const name = `the column "${column}" of "${collection}"`
    if (!info) {
        yield `the collection "${collection}" has no column "${column}"`
        return
    }
    yield* tableNameProblems(schema, collection, column)
    if (info.type === 'id') {
        if (type !== 'relation' && type !== 'text') yield `${name} is a relation or a text`
        return
    }
    const reads = textDay ? ['text'] : READS[type]
    if (!reads?.includes(info.type)) yield `${name} is ${info.type}, which ${type} cannot read`
    for (const { value } of options) {
        if (info.values && !info.values.includes(value)) yield `${name} has no option "${value}"`
    }
}

/** The columns with the ids of a link: the collection of the column, and the column. */
function columnsOfLink(source: ReportSource, name: string): [string, string][] {
    const parts = partsOf(source)
    if (!parts) return collectionsOf(source).map(collection => [collection, name])
    return parts.flatMap(({ collection, columns = {} }): [string, string][] => {
        const column = own(columns, name)
        return column ? [[collection, column]] : []
    })
}

function* linkProblems(
    schema: SchemaInfo,
    source: ReportSource,
    entries: Entries,
    link: SourceLink
) {
    const target = entries.get(link.target)
    if (!target) return
    const [from, to] = link.field ? [source, target] : [target, source]
    const targets = collectionsOf(to)
    // A relation has one target. So a source with parts can hold the id of a row of another one with parts as text
    const canBeText = link.field !== undefined && partsOf(source) && partsOf(target)
    for (const [collection, column] of columnsOfLink(from, link.field ?? link.backField ?? '')) {
        for (const problem of tableNameProblems(schema, collection, column))
            yield `link "${link.key}": ${problem}`
        const info = infoOf(schema, collection, column)
        if (info?.type === 'text' && canBeText) continue
        if (info?.type !== 'relation' || !targets.includes(info.target ?? '')) {
            const names = targets.map(one => `"${one}"`).join(' or ')
            yield `link "${link.key}": "${column}" of "${collection}" is no relation to ${names}`
        }
    }
}

/** Each column that a condition of a report can be on: the collection, and the column. */
function columnsRead(source: ReportSource, entries: Entries): [string, string][] {
    const parts = partsOf(source)
    if (parts) {
        return parts.flatMap(({ collection, columns = {} }) =>
            Object.values(columns).map((column): [string, string] => [collection, column])
        )
    }
    const links = [...entries.values()].flatMap(entry =>
        // A link of the source to itself has both of them here
        entry.links.flatMap(({ target, field, backField }) => [
            entry.key === source.key ? field : undefined,
            target === source.key ? backField : undefined,
        ])
    )
    const names = [...source.fields.map(({ key, column = key }) => column), ...links]
    return collectionsOf(source).flatMap(collection =>
        names.flatMap((name): [string, string][] => (name ? [[collection, name]] : []))
    )
}

/** The server refuses a filter on a field with a read rule (G152), and only this check knows which fields have one. */
function* maskedProblems(source: ReportSource, entries: Entries, schema: SchemaInfo) {
    const { maskedColumns = [] } = source
    const masked = new Set(
        columnsRead(source, entries).flatMap(([collection, column]) =>
            infoOf(schema, collection, column)?.isMasked ? [column] : []
        )
    )
    for (const name of masked) {
        if (!maskedColumns.includes(name))
            yield `the column "${name}" has a read rule, so it needs a place in \`maskedColumns\``
    }
    for (const name of maskedColumns) {
        if (!masked.has(name))
            yield `\`maskedColumns\` names "${name}", and the source reads no such column with a read rule`
    }
}

export function* schemaProblems(source: ReportSource, entries: Entries, schema: SchemaInfo) {
    const collections = collectionsOf(source)
    const missing = collections.filter(collection => !own(schema, collection))
    for (const collection of missing) yield `there is no collection "${collection}"`
    for (const collection of source.watch ?? []) {
        if (!own(schema, collection)) yield `there is no collection "${collection}" to watch`
    }
    if (missing.length > 0) return
    yield* maskedProblems(source, entries, schema)
    const parts = partsOf(source)
    for (const field of source.fields) {
        const columns = parts
            ? columnsOfLink(source, field.key)
            : collections.map((one): [string, string] => [one, field.column ?? field.key])
        for (const [collection, column] of columns) {
            for (const problem of columnProblems(schema, collection, column, field))
                yield `field "${field.key}": ${problem}`
        }
    }
    const isField = new Set(source.fields.map(({ key }) => key))
    for (const { collection, columns = {} } of parts ?? []) {
        for (const [key, column] of Object.entries(columns)) {
            if (!isField.has(key) && !infoOf(schema, collection, column))
                yield `key "${key}": the collection "${collection}" has no column "${column}"`
        }
    }
    for (const link of source.links) yield* linkProblems(schema, source, entries, link)
}
