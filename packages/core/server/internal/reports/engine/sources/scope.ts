import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import {
    ID_FIELD,
    type SourceDefinition,
    type SourceField,
} from '@tinycld/core/shared/internal/reports/definition/sources'

/** A condition of `scope`. With no value, no row has it. */
export interface TableCondition {
    readonly field: SourceField
    readonly equals: string | number | boolean | undefined
}

/** No row has the value. */
const NOTHING: TableCondition = { field: ID_FIELD, equals: undefined }

function conditionsOf({ entry }: SourceTable, query: ReportReader['query']): TableCondition[] {
    const given = entry.scope?.(query) ?? []
    // A package that forgets a missing part of the query must not show the rows of each page
    if (given.length === 0) return [NOTHING]
    return given.map(({ field: key, equals }) => {
        const field = key === ID_FIELD.key ? ID_FIELD : entry.fields.find(one => one.key === key)
        if (!field) throw new Error(`the scope of ${entry.key} names no field of it: ${key}`)
        // `query.company` of a query without it is undefined, and a row with an empty value is of no page
        const isEmpty = equals === undefined || equals === null || equals === ''
        // `Number(query.year)` of a query without it, or with another text
        const isNoNumber = typeof equals === 'number' && !Number.isFinite(equals)
        return { field, equals: isEmpty || isNoNumber ? undefined : equals }
    })
}

/** The tables of the sources that a report reads, with the conditions that each source makes of the query. */
export function scopedTables(
    tables: ReadonlyMap<string, SourceTable>,
    used: Iterable<SourceDefinition>,
    query: ReportReader['query']
): ReadonlyMap<string, SourceTable> {
    const scoped = new Map(tables)
    for (const { key } of used) {
        const table = tables.get(key)
        if (table?.entry.scope)
            scoped.set(key, { ...table, conditions: conditionsOf(table, query) })
    }
    return scoped
}
