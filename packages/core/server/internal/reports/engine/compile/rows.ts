import {
    boundOf,
    type ColumnBound,
    filterOf,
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
import { filterSets } from '@tinycld/core/server/internal/reports/engine/sql/filters'
import {
    alias,
    type FieldFilter,
    type FieldValue,
    field,
    type IsUsed,
    MOST_PRIOR_ROWS,
    type Name,
    type Prior,
    type PriorFilter,
    type Rows,
    rowsSql,
    type Source,
    type Stored,
    storedSql,
    storedStatement,
    type Table,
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
    readonly #rows = new Map<Name, RowSet>()
    #before?: Map<Place, Map<Branch, Before | undefined>>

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

    register(rows: RowSet) {
        this.#rows.set(rows.name, rows)
    }

    /** The set that has the value of this name. A value of a step has none. */
    rowsOf(name: Name): RowSet | undefined {
        const set = this.setOf(name)
        return set && this.#rows.get(set)
    }

    /** Writes the rows of the sets. No set changes in that time, so each statement before it is made one time. */
    write<T>(make: () => T): T {
        this.#before = new Map()
        try {
            return make()
        } finally {
            this.#before = undefined
        }
    }

    once(place: Place, branch: Branch, make: () => Before | undefined): Before | undefined {
        const known = this.#before?.get(place) ?? new Map<Branch, Before | undefined>()
        this.#before?.set(place, known)
        // Each link has the statement of the link before in it, so without this the work grows two times with each link
        if (!known.has(branch)) known.set(branch, make())
        return known.get(branch)
    }
}

/** A statement that runs before, with all its values. */
interface Before extends Omit<Prior, 'column'> {
    readonly values: readonly Stored[]
}

/** The rows of another set, or of a step, that these rows belong to. */
export interface Parent {
    readonly name: Name
    /** Their name in those rows. */
    readonly ids: Name
    /** The field here that holds the id of the parent: `id` for the records that the parents name. */
    readonly backField: string
    /** The ids themselves, when they are known before the statement. */
    readonly values?: readonly string[]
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
    /** Those that an index can serve, by the key of the field. */
    readonly scopeFilters: readonly FieldFilter[]
    readonly join?: {
        readonly from: Place
        readonly id: Stored
        readonly to: Stored
        readonly required: boolean
    }
}

/** The own value of a set with `Known` is one of the values there, or it is blank. `all`: the rows of both. */
type Branch = 'found' | 'blank' | 'all'

/** What one read of a place has. */
interface PlaceRead {
    readonly place: Place
    readonly bounds: readonly ColumnBound[]
    readonly branch: Branch
    /** The place of the rows themselves, with the test of the parent. */
    readonly hasParent: boolean
}

const joinedRead = (place: Place, branch: Branch): PlaceRead => ({
    place,
    bounds: [],
    branch,
    hasParent: false,
})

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

const SCALARS: Partial<Record<SourceField['type'], string>> = {
    number: 'number',
    money: 'number',
    bool: 'boolean',
    text: 'string',
    select: 'string',
    relation: 'string',
}

/**
 * The condition beside the rows finds the number 5 for the text '5', and the filter of the server does not. A day is a part
 * of an instant, which no filter reads, and nobody asks for one instant.
 */
const isOfType = ({ type }: SourceField, value: FieldValue) => typeof value === SCALARS[type]

/** Rows of one source that the reader may see, each with the records that its `toOne` links name. */
export class RowSet {
    readonly name: Name
    readonly #places = new Map<string, Place>()
    readonly #columns = new Map<string, { name: Name; value: Stored; place: Place }>()
    /** The values that the filters of other sets need. */
    readonly #asked = new Set<Name>()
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
        names.register(this)
        this.#places.set('', this.#placeOf(source))
        if (!parent) return
        this.#parent = parent
        names.rowsOf(parent.ids)?.ask(parent.ids)
        this.parentId = names.next('p', this.name)
        const base = this.#place([])
        this.#columns.set('parent', {
            name: this.parentId,
            value: this.#column(base, parent.backField),
            place: base,
        })
    }

    /** Another set needs this value in a statement before. */
    ask(name: Name) {
        this.#asked.add(name)
    }

    #table(source: string): SourceTable {
        const found = this.tables.get(source)
        if (found) return found
        throw new Error(`the source ${source} has no table`)
    }

    #placeOf(source: string): Place {
        const table = this.#table(source)
        const name = this.names.next('t')
        const place = { name, table, union: new Map<string, Name>(), scopeFilters: [] }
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
        const scopeFilters = table.conditions.flatMap(({ field, equals }) =>
            equals !== undefined && isOfType(field, equals)
                ? [{ field: field.key, values: [equals] }]
                : []
        )
        return { ...place, scope, scopeFilters }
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
        const place: Place = { ...base, join: { from, id, to, required: hop.required } }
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

    #value(id: string, place: Place, make: () => Stored): Name {
        const known = this.#columns.get(id)
        if (known) return known.name
        const name = this.names.next('x', this.name)
        this.#columns.set(id, { name, value: make(), place })
        return name
    }

    /** The value of a field of the record at the end of the links, null when the reader cannot see that record. */
    field(hops: readonly Hop[], read: SourceField): Name {
        const place = this.#place(hops)
        return this.#value(`${hopsKey(hops)}.${read.key}`, place, () =>
            storedValue(this.#column(place, read.key, true), read)
        )
    }

    /** The id of the record at the end of the links. */
    id(hops: readonly Hop[]): Name {
        const place = this.#place(hops)
        return this.#value(`${hopsKey(hops)}.id`, place, () => this.#column(place, 'id', true))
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
        this.names.rowsOf(ids)?.ask(ids)
    }

    /** The values of `name` here, from a statement that can run before. */
    prior(name: Name): Prior | undefined {
        const column = [...this.#columns.values()].find(one => one.name === name)
        return column && this.#priorOf(column.place, column.value, 'all')
    }

    /**
     * The value of a place in a statement of these rows alone. It can have more rows than this set: a filter that comes from it
     * then keeps more rows, and the tests beside the rows are still there.
     */
    #priorOf(place: Place, value: Stored, branch: Branch): Prior | undefined {
        const found = this.names.once(place, branch, () => this.#before(place, branch))
        if (!found) return
        const { values, ...prior } = found
        return { ...prior, column: values.indexOf(value) }
    }

    #before(place: Place, branch: Branch): Before | undefined {
        const base = this.#place([])
        const read = { place: base, bounds: this.#bounds, branch, hasParent: false }
        // It would read the first rows of a full read for nothing
        if (!base.table.parts.every(part => this.#isNarrow(read, part))) return
        const places = [...this.#places.values()]
        const values = [
            ...places.flatMap(({ join }) => (join?.from === place ? [join.to] : [])),
            ...[...this.#columns.values()].flatMap(column =>
                column.place === place && this.#asked.has(column.name) ? [column.value] : []
            ),
        ]
        const columns = values.map((one, i) => rowsSql`${one} AS ${alias(`c${i}`)}`)
        const chain: Place[] = []
        for (let at: Place | undefined = place; at?.join; at = at.join.from) chain.unshift(at)
        const rows = this.#rows(read)
        let from = rowsSql`${rows} AS ${base.name}`
        for (const one of chain) from = this.#joined(from, one, branch, false)
        const tests = [...base.scope, ...this.#tests(read)]
        const where = tests.length > 0 ? rowsSql`WHERE ${rowsSql.join(tests, ' AND ')}` : rowsSql``
        const statement = storedStatement(
            rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${from} ${where} LIMIT ${MOST_PRIOR_ROWS + 1}`
        )
        const { join } = place
        const inner = join && this.#priorOf(join.from, join.to, branch)?.statement
        return { statement, values, base: rows, ...(inner && { inner }) }
    }

    #parentTest(column: Stored): Rows[] {
        const parent = this.#parent
        return parent ? [rowsSql`${column} IN (SELECT ${parent.ids} FROM ${parent.name})`] : []
    }

    #isFullRead = (bounds: readonly ColumnBound[]) => !this.#parent && hasMostRows(bounds)

    #test(bound: ColumnBound, column: Stored, all: readonly ColumnBound[]): Rows {
        // The `+` keeps SQLite from the index
        return rowsSql`${bound.test(this.#isFullRead(all) ? storedSql`+${column}` : column)}`
    }

    /** The values of the rows around that the rows of the place belong to, by the column that has them. */
    #priorsOf({ place, branch }: PlaceRead, part: TablePart): PriorFilter[] {
        const { join, table } = place
        const use = 'values'
        if (join) {
            const prior = this.#priorOf(join.from, join.to, branch)
            return prior ? [{ field: 'id', prior, use }] : []
        }
        const priorOf = (name: Name) => this.names.rowsOf(name)?.prior(name)
        const found: PriorFilter[] = []
        const parent = this.#parent
        const back = parent && linkColumn(table, part, parent.backField)
        const ofParent = back && priorOf(parent.ids)
        if (ofParent) found.push({ field: back, prior: ofParent, use })
        const known = this.#known
        const prior = known && branch !== 'all' && priorOf(known.ids)
        if (!prior) return found
        if (branch === 'blank') return [...found, { field: 'id', prior, use: 'blank' }]
        const { key, isLink } = known.bound
        const own = isLink ? linkColumn(table, part, key) : part.columns.get(key)
        return own ? [...found, { field: own, prior, use }] : found
    }

    #filtersOf({ place, bounds }: PlaceRead, part: TablePart): FieldFilter[] {
        const { table, scopeFilters } = place
        const ofScope = scopeFilters.flatMap(filter => {
            const column = part.columns.get(filter.field)
            return column ? [{ ...filter, field: column }] : []
        })
        const ofBounds = bounds.flatMap(bound => {
            const { key, isLink } = bound
            const column = isLink ? linkColumn(table, part, key) : part.columns.get(key)
            return column ? filterOf(bound, column) : []
        })
        const { values, backField } = this.#parent ?? {}
        const back = !place.join && values && backField && linkColumn(table, part, backField)
        return [...ofScope, ...ofBounds, ...(back ? [{ field: back, values }] : [])]
    }

    /** The rows of a part, with the filters that the server puts beside the read rule. */
    #partRows(read: PlaceRead, part: TablePart): Table {
        // The server refuses a filter on a field that it hides from some readers
        const { maskedColumns = [] } = read.place.table.entry
        const isShown = ({ field }: FieldFilter | PriorFilter) => !maskedColumns.includes(field)
        const filters = this.#filtersOf(read, part).filter(isShown)
        return table(part.collection, filters, this.#priorsOf(read, part).filter(isShown))
    }

    /** An index can find the rows. */
    #isNarrow(read: PlaceRead, part: TablePart): boolean {
        const { shape } = this.#partRows(read, part)
        if (shape.type !== 'table') return false
        return shape.priors.length > 0 || filterSets(shape.filters).length > 0
    }

    #unionRows(read: PlaceRead): Rows {
        const { place, bounds, hasParent } = read
        const { table, union } = place
        const held = table.parts.filter(part => bounds.every(bound => bound.canHold(part)))
        // A union of no part has no columns
        const parts = held.length > 0 ? held : table.parts.slice(0, 1)
        const selects = parts.map(part => {
            const tests: Rows[] = bounds
                .filter(({ key }) => part.columns.has(key))
                .map(bound => this.#test(bound, partValue(part, bound.key), bounds))
            if (hasParent && this.#parent) {
                tests.push(...this.#parentTest(partValue(part, this.#parent.backField)))
            }
            if (held.length === 0) tests.push(rowsSql`0`)
            const columns = [...union].map(
                ([key, name]) => rowsSql`${partValue(part, key)} AS ${name}`
            )
            const from = this.#partRows(read, part)
            const select = rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${from}`
            if (tests.length === 0) return select
            return rowsSql`${select} WHERE ${rowsSql.join(tests, ' AND ')}`
        })
        return rowsSql`(${rowsSql.join(selects, ' UNION ALL ')})`
    }

    #rows(read: PlaceRead): Rows {
        const { table } = read.place
        const [part] = table.parts
        if (table.isUnion || !part) return this.#unionRows(read)
        return rowsSql`${this.#partRows(read, part)}`
    }

    #tests({ place, bounds, hasParent }: PlaceRead): Rows[] {
        if (place.table.isUnion) return []
        const tests = bounds.map(bound =>
            this.#test(bound, this.#column(place, bound.key, !bound.isLink), bounds)
        )
        const parent = this.#parent
        if (parent && hasParent)
            tests.push(...this.#parentTest(this.#column(place, parent.backField)))
        return tests
    }

    /** `from` with the records of a link. A row with no record that the reader sees stays, when it is not `isRequired`. */
    #joined(from: Rows, place: Place, branch: Branch, isRequired: boolean): Rows {
        const { join, name, scope } = place
        if (!join) return from
        const on = rowsSql.join([rowsSql`${join.id} = ${join.to}`, ...scope], ' AND ')
        const rows = rowsSql`${this.#rows(joinedRead(place, branch))} AS ${name}
                ON ${on}`
        return isRequired ? rowsSql`${from} JOIN ${rows}` : rowsSql`${from} LEFT JOIN ${rows}`
    }

    /** The rows with the values that the statement reads. Take it after the last value is asked for. */
    source(): Source {
        const rows = (isUsed: IsUsed) => this.names.write(() => this.#written(isUsed))
        return { name: this.name, rows }
    }

    #written(isUsed: IsUsed): Rows {
        const known = this.#known
        if (!known) return this.#select(isUsed, this.#bounds, 'all')
        // A blank value is equal to a blank one. No index finds those rows: SQLite reads all of them, but only when there is a
        // blank one on the other side. That side is the outer loop. The stored value can be an empty text or the id of a
        // record that the reader cannot see: then the value is blank, and the row is in the second read only
        const { name, ids, own, bound } = known
        const value = [...this.#columns.values()].find(column => column.name === own)?.value
        if (!value) throw new Error('the set has no such value')
        // The tests here read it
        const isRead: IsUsed = one => one === own || isUsed(one)
        const found = this.#select(isRead, [...this.#bounds, bound], 'found', {
            test: rowsSql`${value} IS NOT NULL`,
        })
        const blank = rowsSql`(SELECT 1 AS ${alias('one')} FROM ${name} WHERE ${ids} IS NULL LIMIT 1)`
        const only = { from: blank, test: rowsSql`${value} IS NULL` }
        const blanks = this.#select(isRead, this.#bounds, 'blank', only)
        return rowsSql`${found} UNION ALL ${blanks}`
    }

    /** The links that these rows need: a required one can leave a row out, and the others only give values. */
    #joinsFor(places: ReadonlySet<Place>): Place[] {
        const needed = new Set(places)
        // A link stands after the one that it starts from
        for (const place of [...this.#places.values()].reverse()) {
            if (place.join?.required) needed.add(place)
            if (place.join && needed.has(place)) needed.add(place.join.from)
        }
        return [...this.#places.values()].filter(place => needed.has(place))
    }

    #select(
        isUsed: IsUsed,
        bounds: readonly ColumnBound[],
        branch: Branch,
        only?: { from?: Rows; test: Rows }
    ): Rows {
        const base = this.#place([])
        const read = { place: base, bounds, branch, hasParent: true }
        const tests = [...base.scope, ...this.#tests(read), ...(only ? [only.test] : [])]
        const used = [...this.#columns.values()].filter(({ name }) => isUsed(name))
        const columns = used.map(({ name, value }) => rowsSql`${value} AS ${name}`)
        // Rows that are only counted
        if (columns.length === 0) columns.push(rowsSql`1 AS ${alias('one')}`)
        let from = rowsSql`${this.#rows(read)} AS ${base.name}`
        if (only?.from) from = rowsSql`${only.from} CROSS JOIN ${from}`
        for (const place of this.#joinsFor(new Set(used.map(({ place }) => place)))) {
            from = this.#joined(from, place, branch, place.join?.required === true)
        }
        const rows = rowsSql`SELECT ${rowsSql.join(columns, ', ')} FROM ${from}`
        return tests.length === 0 ? rows : rowsSql`${rows} WHERE ${rowsSql.join(tests, ' AND ')}`
    }
}
