import type { ColumnBound } from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import {
    linkColumn,
    type SourceTable,
    type TablePart,
} from '@tinycld/core/server/internal/reports/engine/sources/build'
import { utcDay } from '@tinycld/core/server/internal/reports/engine/sql/days'
import {
    alias,
    field,
    type Name,
    type Rows,
    rowsSql,
    type Source,
    type Stored,
    storedSql,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { selectValue } from '@tinycld/core/server/internal/reports/engine/sql/text'
import { type Hop, hopsKey } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SourceField } from '@tinycld/core/shared/internal/reports/definition/sources'

// This is the one place that reads tables. A `RowSet` gives the rows inside a barrier (`statement` in `sql/fragment`), and it
// takes no formula: only the names of fields and links, and bounds of a stored field against a bound value.

/** Names that no other part of the statement has, so a value is read by its name alone. */
export class Names {
    #count = 0

    next(letter: string): Name {
        this.#count += 1
        return alias(`${letter}${this.#count}`)
    }
}

/** The rows of another set, or of a step, that these rows belong to. */
export interface Parent {
    readonly name: Name
    /** Their name in those rows. */
    readonly ids: Name
    /** The field here that holds the id of the parent: `id` for the records that the parents name. */
    readonly backField: string
}

/** One source in the FROM of a set. */
interface Place {
    readonly name: Name
    readonly table: SourceTable
    /** The names that a union gives the columns of its parts. */
    readonly union: Map<string, Name>
    readonly join?: { readonly id: Stored; readonly to: Stored; readonly required: boolean }
}

const rowsOf = ({ collection }: TablePart) => table(collection)

const partValue = (part: TablePart, key: string): Stored => {
    const column = part.columns.get(key)
    if (column) return storedSql`${field(part.collection, column)}`
    return storedSql`${part.values.get(key) ?? null}`
}

function storedValue(column: Stored, { type, textDay }: SourceField): Stored {
    if (type === 'date') {
        return textDay ? storedSql`NULLIF(substr(${column}, 1, 10), '')` : utcDay(column)
    }
    // An empty one and one of a hidden record are the same: null
    return type === 'select' || type === 'relation' ? selectValue(column) : column
}

/** Rows of one source that the reader may see, each with the records that its `toOne` links name. */
export class RowSet {
    readonly name: Name
    readonly #places = new Map<string, Place>()
    readonly #columns = new Map<string, { name: Name; value: Stored }>()
    readonly #bounds: ColumnBound[] = []
    readonly #parent?: Parent
    /** The field with the id of the parent. */
    readonly parentId?: Name

    constructor(
        readonly names: Names,
        readonly tables: ReadonlyMap<string, SourceTable>,
        source: string,
        parent?: Parent
    ) {
        this.name = names.next('v')
        this.#places.set('', {
            name: names.next('t'),
            table: this.#table(source),
            union: new Map(),
        })
        if (!parent) return
        this.#parent = parent
        this.parentId = names.next('p')
        const base = this.#place([])
        this.#columns.set('parent', {
            name: this.parentId,
            value: this.#column(base, parent.backField),
        })
    }

    #table(source: string): SourceTable {
        const found = this.tables.get(source)
        if (found) return found
        throw new Error(`the source ${source} has no table`)
    }

    #place(hops: readonly Hop[]): Place {
        const key = hopsKey(hops)
        const known = this.#places.get(key)
        if (known) return known
        const hop = hops.at(-1)
        const from = this.#place(hops.slice(0, -1))
        if (!hop?.link.field) throw new Error('only a link to one record is joined')
        const to = this.#column(from, hop.link.field)
        const base = {
            name: this.names.next('t'),
            table: this.#table(hop.to.key),
            union: new Map<string, Name>(),
        }
        const id = this.#column(base, 'id', true)
        const place: Place = { ...base, join: { id, to, required: hop.required } }
        this.#places.set(key, place)
        return place
    }

    /** The stored column of a key: a field of the source, or the `field` or `backField` of a link. */
    #column(place: Place, key: string, isField = false): Stored {
        const { name, table, union } = place
        const [part] = table.parts
        if (!table.isUnion && part) {
            const column = isField ? part.columns.get(key) : linkColumn(table, part, key)
            if (column) return storedSql`${name}.${field(part.collection, column)}`
            throw new Error(`the source ${table.entry.key} has no column ${key}`)
        }
        const known = union.get(key)
        const column = known ?? this.names.next('u')
        union.set(key, column)
        return storedSql`${name}.${column}`
    }

    #value(id: string, make: () => Stored): Name {
        const known = this.#columns.get(id)
        if (known) return known.name
        const name = this.names.next('x')
        this.#columns.set(id, { name, value: make() })
        return name
    }

    /** The value of a field of the record at the end of the links, null when the reader cannot see that record. */
    field(hops: readonly Hop[], read: SourceField): Name {
        const place = this.#place(hops)
        return this.#value(`${hopsKey(hops)}.${read.key}`, () =>
            storedValue(this.#column(place, read.key, true), read)
        )
    }

    /** The id of the record at the end of the links. */
    id(hops: readonly Hop[]): Name {
        const place = this.#place(hops)
        return this.#value(`${hopsKey(hops)}.id`, () => this.#column(place, 'id', true))
    }

    /** Only the rows inside the bound: an index can find them. */
    bound(bound: ColumnBound) {
        this.#bounds.push(bound)
    }

    #parentTest(column: Stored): Rows[] {
        const parent = this.#parent
        return parent ? [rowsSql`${column} IN (SELECT ${parent.ids} FROM ${parent.name})`] : []
    }

    #unionRows({ table, union }: Place, isBase: boolean): Rows {
        const bounds = isBase ? this.#bounds : []
        const read = table.parts.filter(part => bounds.every(bound => bound.canHold(part)))
        // A union of no part has no columns
        const parts = read.length > 0 ? read : table.parts.slice(0, 1)
        const selects = parts.map(part => {
            const tests: Rows[] = bounds
                .filter(({ key }) => part.columns.has(key))
                .map(bound => rowsSql`${bound.test(partValue(part, bound.key))}`)
            if (isBase && this.#parent) {
                tests.push(...this.#parentTest(partValue(part, this.#parent.backField)))
            }
            if (read.length === 0) tests.push(rowsSql`0`)
            const columns = [...union].map(
                ([key, name]) => rowsSql`${partValue(part, key)} AS ${name}`
            )
            const select = rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${rowsOf(part)}`
            if (tests.length === 0) return select
            return rowsSql`${select} WHERE ${rowsSql.join(tests, ' AND ')}`
        })
        return rowsSql`(${rowsSql.join(selects, ' UNION ALL ')})`
    }

    #rows(place: Place, isBase = false): Rows {
        const { table } = place
        const [part] = table.parts
        if (table.isUnion || !part) return this.#unionRows(place, isBase)
        return rowsSql`${rowsOf(part)}`
    }

    #tests(base: Place): Rows[] {
        if (base.table.isUnion) return []
        const tests = this.#bounds.map(
            bound => rowsSql`${bound.test(this.#column(base, bound.key, !bound.isLink))}`
        )
        const parent = this.#parent
        if (parent) tests.push(...this.#parentTest(this.#column(base, parent.backField)))
        return tests
    }

    /** The rows with each value that was asked for up to now. */
    source(): Source {
        const base = this.#place([])
        const tests = this.#tests(base)
        const columns = [...this.#columns.values()].map(
            ({ name, value }) => rowsSql`${value} AS ${name}`
        )
        let from = rowsSql`${this.#rows(base, true)} AS ${base.name}`
        for (const place of this.#places.values()) {
            const { join } = place
            if (!join) continue
            const rows = rowsSql`${this.#rows(place)} AS ${place.name}
                ON ${join.id} = ${join.to}`
            from = join.required
                ? rowsSql`${from} JOIN ${rows}`
                : rowsSql`${from} LEFT JOIN ${rows}`
        }
        const rows = rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${from}`
        if (tests.length === 0) return { name: this.name, rows }
        return { name: this.name, rows: rowsSql`${rows} WHERE ${rowsSql.join(tests, ' AND ')}` }
    }
}
