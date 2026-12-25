import {
    boundOf,
    type ColumnBound,
    hasMostRows,
    type StoredField,
    widest,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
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
    readonly #sets = new Map<Name, Name>()

    /** `set`: the rows that have the value of this name. */
    next(letter: string, set?: Name): Name {
        this.#count += 1
        const name = alias(`${letter}${this.#count}`)
        if (set) this.#sets.set(name, set)
        return name
    }

    setOf(name: Name): Name | undefined {
        return this.#sets.get(name)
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

/** The values `ids` of other rows, blank or not, that a value of these rows is equal to. */
interface Known {
    readonly name: Name
    readonly ids: Name
    readonly own: Name
    readonly bound: ColumnBound
}

/** One source in the FROM of a set. */
interface Place {
    readonly name: Name
    readonly table: SourceTable
    /** The names that a union gives the columns of its parts. */
    readonly union: Map<string, Name>
    /** The conditions of `scope`: a record outside of them is as a hidden one. */
    readonly scope: readonly Rows[]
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
    #bounds: readonly ColumnBound[] = []
    readonly #parent?: Parent
    #known?: Known
    /** The field with the id of the parent. */
    readonly parentId?: Name

    constructor(
        readonly names: Names,
        readonly tables: ReadonlyMap<string, SourceTable>,
        source: string,
        parent?: Parent
    ) {
        this.name = names.next('v')
        this.#places.set('', this.#placeOf(source))
        if (!parent) return
        this.#parent = parent
        this.parentId = names.next('p', this.name)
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

    #placeOf(source: string): Place {
        const table = this.#table(source)
        const place = { name: this.names.next('t'), table, union: new Map<string, Name>() }
        if (!table.entry.scope) return { ...place, scope: [] }
        // Without them, the report would show the rows of each page
        if (!table.conditions) throw new Error(`the scope of ${source} has no query`)
        const scope = table.conditions.map(({ field, equals }) => {
            if (equals === undefined) return rowsSql`0`
            const column = this.#column({ ...place, scope: [] }, field.key, true)
            // The column alone, so an index can find the rows. No value here is blank
            const value = field.type === 'date' ? storedValue(column, field) : column
            return rowsSql`${value} = ${equals}`
        })
        return { ...place, scope }
    }

    #place(hops: readonly Hop[]): Place {
        const key = hopsKey(hops)
        const known = this.#places.get(key)
        if (known) return known
        const hop = hops.at(-1)
        const from = this.#place(hops.slice(0, -1))
        if (!hop?.link.field) throw new Error('only a link to one record is joined')
        const to = this.#column(from, hop.link.field)
        const base = this.#placeOf(hop.to.key)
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
        const name = this.names.next('x', this.name)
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
        this.#bounds = [...this.#bounds, bound]
    }

    get bounds() {
        return this.#bounds
    }

    /** Also the rows inside these bounds, when they have all rows up to now or the rows up to now have all of them. */
    widen(bounds: readonly ColumnBound[]): boolean {
        const wide = widest(this.#bounds, bounds)
        if (wide) this.#bounds = wide
        return Boolean(wide)
    }

    /** Only the rows whose value `own` is one of `ids` in the rows `name`, for an index on its stored field. */
    within(stored: StoredField, own: Name, { name, ids }: Pick<Parent, 'name' | 'ids'>) {
        if (this.#known) return
        const { key, isLink } = stored
        const test = (column: Stored) => storedSql`${column} IN (SELECT ${ids} FROM ${name})`
        const bound = boundOf({ key, isLink }, test, {})
        this.#known = { name, ids, own, bound }
    }

    #parentTest(column: Stored): Rows[] {
        const parent = this.#parent
        return parent ? [rowsSql`${column} IN (SELECT ${parent.ids} FROM ${parent.name})`] : []
    }

    #test(bound: ColumnBound, column: Stored, all: readonly ColumnBound[]): Rows {
        // The `+` keeps SQLite from the index
        const isFullRead = !this.#parent && hasMostRows(all)
        return rowsSql`${bound.test(isFullRead ? storedSql`+${column}` : column)}`
    }

    #unionRows({ table, union }: Place, bounds: readonly ColumnBound[], isBase: boolean): Rows {
        const read = table.parts.filter(part => bounds.every(bound => bound.canHold(part)))
        // A union of no part has no columns
        const parts = read.length > 0 ? read : table.parts.slice(0, 1)
        const selects = parts.map(part => {
            const tests: Rows[] = bounds
                .filter(({ key }) => part.columns.has(key))
                .map(bound => this.#test(bound, partValue(part, bound.key), bounds))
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

    #rows(place: Place, bounds: readonly ColumnBound[] = [], isBase = false): Rows {
        const { table } = place
        const [part] = table.parts
        if (table.isUnion || !part) return this.#unionRows(place, bounds, isBase)
        return rowsSql`${rowsOf(part)}`
    }

    #tests(base: Place, bounds: readonly ColumnBound[]): Rows[] {
        if (base.table.isUnion) return []
        const tests = bounds.map(bound =>
            this.#test(bound, this.#column(base, bound.key, !bound.isLink), bounds)
        )
        const parent = this.#parent
        if (parent) tests.push(...this.#parentTest(this.#column(base, parent.backField)))
        return tests
    }

    /** The rows with each value that was asked for up to now. */
    source(): Source {
        const known = this.#known
        if (!known) return { name: this.name, rows: this.#select(this.#bounds) }
        // A blank value is equal to a blank one. No index finds those rows: SQLite reads all of them, but only when there is a
        // blank one on the other side. That side is the outer loop. The stored value can be an empty text or the id of a
        // record that the reader cannot see: then the value is blank, and the row is in the second read only
        const { name, ids, own, bound } = known
        const value = [...this.#columns.values()].find(column => column.name === own)?.value
        if (!value) throw new Error('the set has no such value')
        const found = this.#select([...this.#bounds, bound], {
            test: rowsSql`${value} IS NOT NULL`,
        })
        const blank = rowsSql`(SELECT 1 AS ${alias('one')} FROM ${name} WHERE ${ids} IS NULL LIMIT 1)`
        const blanks = this.#select(this.#bounds, { from: blank, test: rowsSql`${value} IS NULL` })
        return { name: this.name, rows: rowsSql`${found} UNION ALL ${blanks}` }
    }

    #select(bounds: readonly ColumnBound[], only?: { from?: Rows; test: Rows }): Rows {
        const base = this.#place([])
        const tests = [...base.scope, ...this.#tests(base, bounds), ...(only ? [only.test] : [])]
        const columns = [...this.#columns.values()].map(
            ({ name, value }) => rowsSql`${value} AS ${name}`
        )
        let from = rowsSql`${this.#rows(base, bounds, true)} AS ${base.name}`
        if (only?.from) from = rowsSql`${only.from} CROSS JOIN ${from}`
        for (const place of this.#places.values()) {
            const { join } = place
            if (!join) continue
            const on = rowsSql.join([rowsSql`${join.id} = ${join.to}`, ...place.scope], ' AND ')
            const rows = rowsSql`${this.#rows(place)} AS ${place.name}
                ON ${on}`
            from = join.required
                ? rowsSql`${from} JOIN ${rows}`
                : rowsSql`${from} LEFT JOIN ${rows}`
        }
        const rows = rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${from}`
        return tests.length === 0 ? rows : rowsSql`${rows} WHERE ${rowsSql.join(tests, ' AND ')}`
    }
}
