import {
    formProblems,
    isCurrencyOf,
    partsOf,
    splitFieldName,
} from '@tinycld/core/server/internal/reports/engine/sources/form'
import { schemaProblems } from '@tinycld/core/server/internal/reports/engine/sources/schema-check'
import type { SchemaInfo } from '@tinycld/core/server/internal/reports/engine/sources/schema-info'
import type { TableCondition } from '@tinycld/core/server/internal/reports/engine/sources/scope'
import { structureProblems } from '@tinycld/core/server/internal/reports/engine/sources/structure'
import type { ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import type {
    SourceDefinition,
    SourceMap,
} from '@tinycld/core/shared/internal/reports/definition/sources'

export interface TablePart {
    /** The address. */
    readonly collection: string
    /** The column for each key. A key that is not here and not in `values` is null in the rows of this part. */
    readonly columns: ReadonlyMap<string, string>
    /** One value for all rows of the part. */
    readonly values: ReadonlyMap<string, string | number | boolean>
}

/** Where the rows of a source are. Only the engine has it: a client and the check of a definition see no collection. */
export interface SourceTable {
    readonly entry: ReportSource
    readonly isUnion: boolean
    /** A source with one collection has one part. */
    readonly parts: readonly TablePart[]
    /** What `scope` of the entry gives for the query of one run: each read of the source has these. */
    readonly conditions?: readonly TableCondition[]
}

export interface BuiltSources {
    readonly sources: SourceMap
    /** By the key of the source, for the sources in `sources`. */
    readonly tables: ReadonlyMap<string, SourceTable>
    /** What is wrong, by the key of each source that is left out. */
    readonly problems: Readonly<Record<string, readonly string[]>>
}

function tableOf(entry: ReportSource): SourceTable {
    const { reads, fields } = entry
    if ('parts' in reads) {
        const parts = reads.parts.map(({ collection, columns = {}, values = {} }) => ({
            collection,
            columns: new Map([['id', 'id'], ...Object.entries(columns)]),
            values: new Map(Object.entries(values)),
        }))
        return { entry, isUnion: true, parts }
    }
    const columns = new Map([
        ['id', 'id'],
        ...fields.map(({ key, column = key }): [string, string] => [key, column]),
    ])
    return {
        entry,
        isUnion: false,
        parts: [{ collection: reads.collection, columns, values: new Map() }],
    }
}

/**
 * The column of a part for the `field` or the `backField` of a link. In a source with one collection this name is the
 * column, and in a source with parts it is a key, which a part can leave out.
 */
export const linkColumn = ({ isUnion }: SourceTable, { columns }: TablePart, name: string) =>
    isUnion ? columns.get(name) : name

function definitionOf({ key, label, fields, links, aliases }: ReportSource): SourceDefinition {
    return {
        key,
        label,
        fields: fields.map(({ column: _, ...field }) => field),
        links,
        ...(aliases && { aliases }),
    }
}

type Entries = ReadonlyMap<string, ReportSource>

/** `unreadable` has the keys of the sources that are not in `entries` because of their structure. */
function* sameCurrencyProblems(
    { fields }: ReportSource,
    entries: Entries,
    unreadable: ReadonlySet<string>
) {
    for (const { key, sameCurrencyAs } of fields) {
        const name = sameCurrencyAs && splitFieldName(sameCurrencyAs)
        if (!name || unreadable.has(name.source)) continue
        const other = entries.get(name.source)
        const field = other?.fields.find(one => one.key === name.field)
        if (!other) yield `field "${key}": there is no source "${name.source}"`
        else if (!field || !other.fields.some(isCurrencyOf(name.field)))
            yield `field "${key}": "${sameCurrencyAs}" is no currency field`
        // Fields of one currency have one name, so there is no chain
        else if (field.sameCurrencyAs)
            yield `field "${key}": "${sameCurrencyAs}" names "${field.sameCurrencyAs}": name that one`
    }
}

function* targetProblems(
    { links }: ReportSource,
    entries: Entries,
    unreadable: ReadonlySet<string>
) {
    for (const { key, target, backField } of links) {
        // `leaveOutLinked` gives the reason
        if (unreadable.has(target)) continue
        const other = entries.get(target)
        if (!other) yield `link "${key}": there is no source "${target}"`
        const parts = other && partsOf(other)
        if (
            backField &&
            parts &&
            !parts.some(({ columns = {} }) => Object.hasOwn(columns, backField))
        )
            yield `link "${key}": no part of "${target}" has a column for "${backField}"`
    }
}

/** Adds each source with a link to a source that is left out, until there is no more of them. */
function leaveOutLinked(entries: Entries, problems: Map<string, string[]>) {
    let isDone = false
    while (!isDone) {
        isDone = true
        for (const { key, links } of entries.values()) {
            const link = links.find(({ target }) => problems.has(target))
            if (!link || problems.has(key)) continue
            problems.set(key, [`link "${link.key}": the source "${link.target}" is left out`])
            isDone = false
        }
    }
}

/**
 * The sources that a report can use. A source with a problem is left out, and each source that links to it.
 *
 * The server has no schema: code of the server cannot import one. So there `schema` is null, and `pnpm run check` finds a
 * column that is not there.
 */
export function buildSources(
    entries: readonly ReportSource[],
    schema: SchemaInfo | null
): BuiltSources {
    const sorted = entries.toSorted((a, b) => (a.key < b.key ? -1 : 1))
    const problems = new Map<string, string[]>()
    for (const entry of sorted) {
        const found = [...structureProblems(entry)]
        if (found.length > 0) problems.set(entry.key, found)
    }
    // From here on, each check reads the lists and the objects of these with no more questions
    const readable = sorted.filter(({ key }) => !problems.has(key))
    const byKey: Entries = new Map(readable.map(entry => [entry.key, entry]))
    const unreadable: ReadonlySet<string> = new Set(problems.keys())
    for (const entry of readable) {
        const found = [...formProblems(entry)]
        // The next checks read a source of a correct form
        if (found.length === 0) {
            found.push(...sameCurrencyProblems(entry, byKey, unreadable))
            found.push(...targetProblems(entry, byKey, unreadable))
            if (schema) found.push(...schemaProblems(entry, byKey, schema))
        }
        if (found.length > 0) problems.set(entry.key, found)
    }
    leaveOutLinked(byKey, problems)
    const sound = sorted.filter(({ key }) => !problems.has(key))
    return {
        sources: new Map(sound.map(entry => [entry.key, definitionOf(entry)])),
        tables: new Map(sound.map(entry => [entry.key, tableOf(entry)])),
        problems: Object.fromEntries(problems),
    }
}
