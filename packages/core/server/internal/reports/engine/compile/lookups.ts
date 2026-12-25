import type { Names, RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import type { Computed } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    anyOf,
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    aliasText,
    type Expression,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import type { SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'

// The SQL of a lookup: one value from the rows of another source. Those rows are a set of their own behind the barrier
// (`RowSet`), and each formula of the lookup is outside of it. There are three forms:
//   together    lookups with one value for all rows around, over the same rows but for their conditions: one read of the rows
//               gives all of them
//   grouped    the rows are read one time and grouped by the values that the `where` compares with the row around. Each row
//               joins its group, so many rows that ask for one value compute it one time
//   correlated  for each row around, a subquery reads the rows. Only for a lookup that compares in another way than `eq`

/** One condition of the `where`. All of them must be true. */
export interface Condition {
    /** `own` is a value of the looked-up row, and `other` one of the row around. The condition says that they are equal. */
    readonly key?: { readonly own: Expression; readonly other: Expression }
    readonly value: SqlValue
    readonly readsAround: boolean
}

export interface LookupParts {
    readonly id: string
    readonly names: Names
    readonly rows: RowSet
    /** It is a sum or a count, and other lookups read the same set. */
    readonly isShared: boolean
    readonly pick: SpecNode['pick']
    readonly value: SqlValue
    readonly valueReadsAround: boolean
    readonly conditions: readonly Condition[]
}

export interface LookupValue {
    readonly value: SqlValue
    /** True where the `where` is unknown for some looked-up row, because it reads a value that is blank for its currencies. */
    readonly isUnknown?: Expression
}

const allOf = (tests: readonly Expression[]) =>
    tests.length > 0 ? sql`(${sql.join(tests, ' AND ')})` : sql`1`

/** With the `+` SQLite makes an index on the looked-up rows. Without it, each row around reads all of them. */
const testOf = ({ key, value }: Condition) =>
    key ? sql`(${key.own} IS +${key.other})` : value.fragment

interface NamedPart {
    readonly name: Expression
    readonly part: Expression
}
const partList = (parts: readonly NamedPart[]) =>
    sql.join(
        parts.map(({ name, part }) => sql`${part} AS ${name}`),
        ', '
    )

/** What is read of the looked-up rows. A lookup of one row also gives other parts of that row. */
abstract class Picked {
    readonly names: Names
    /** The value on each looked-up row. */
    readonly value: SqlValue
    readonly #columns: NamedPart[]
    readonly own: Expression
    readonly mixed?: Expression

    constructor(
        readonly parts: LookupParts,
        /** The parts of each row, by the name that the picks read. */
        columns: NamedPart[] = [],
        /** The other rows have no value. */
        only?: Expression
    ) {
        this.#columns = columns
        this.names = parts.names
        const { value, pick } = parts
        const { isMixed } = value
        this.value = withBlank(value)
        const inside = (part: Expression) =>
            this.column(only ? sql`(CASE WHEN ${only} THEN ${part} END)` : part)
        // A blank amount of two currencies is a value, only not one to show
        const isCounted = pick === 'count' && isMixed
        this.own = inside(
            isCounted
                ? sql`(CASE WHEN ${isMixed} THEN 1 ELSE ${value.fragment} END)`
                : this.value.fragment
        )
        if (isMixed && !isCounted) this.mixed = inside(isMixed)
    }

    column(part: Expression): Expression {
        const name = sql`${this.names.next('a')}`
        this.#columns.push({ name, part })
        return name
    }

    /** The rows with these conditions. The parts come from a step of their own, so SQLite takes no total for one around. */
    protected from(where: Expression): Expression {
        return sql`(SELECT ${partList(this.#columns)} FROM ${this.parts.rows.name} WHERE ${where})`
    }

    /** One figure over the rows. */
    abstract total(make: (own: Expression) => Expression): Expression
    /** A part of the row with the smallest or the largest value. `tie` chooses between two rows with one value. */
    abstract ofRow(part: Expression): Expression
    abstract isAnyMixed(): Expression | undefined
}

const isLast = ({ pick }: LookupParts) => pick === 'max'

function rowOrder(parts: LookupParts, own: Expression, tie: Expression | undefined): Expression {
    const order = isLast(parts) ? sql`${own} DESC` : sql`${own}`
    return tie ? sql`${order}, ${tie}` : order
}

class Correlated extends Picked {
    readonly #put: (part: Expression) => Expression

    constructor(
        parts: LookupParts,
        put: (part: Expression) => Expression,
        readonly tie: Expression | undefined
    ) {
        super(parts)
        this.#put = put
    }

    #tieName?: Expression

    total(make: (own: Expression) => Expression): Expression {
        const total = make(this.own)
        return this.#put(sql`(SELECT ${total} FROM ${this.#rows()})`)
    }

    #rows() {
        return this.from(allOf(this.parts.conditions.map(testOf)))
    }

    ofRow(part: Expression): Expression {
        const column = this.column(part)
        if (this.tie) this.#tieName ??= this.column(this.tie)
        const order = rowOrder(this.parts, this.own, this.#tieName)
        return this.#put(
            sql`(SELECT ${column} FROM ${this.#rows()} WHERE ${this.own} IS NOT NULL ORDER BY ${order} LIMIT 1)`
        )
    }

    isAnyMixed() {
        const { mixed } = this
        return mixed && this.total(() => sql`max(${mixed})`)
    }
}

/** The rows are grouped by the values that the row around has too. Its text is made last, so it has all parts. */
class Grouped extends Picked {
    readonly #keys: readonly { readonly name: Expression; readonly other: Expression }[]
    readonly #totals: { readonly name: Expression; readonly total: Expression }[] = []
    readonly #tieName?: Expression

    constructor(
        parts: LookupParts,
        /** A part of the row is asked for, so the rows of a group have an order. */
        readonly isRow: boolean,
        tie: Expression | undefined
    ) {
        super(parts)
        this.#keys = parts.conditions.flatMap(({ key }) =>
            key ? [{ name: this.column(key.own), other: key.other }] : []
        )
        this.#tieName = tie && this.column(tie)
    }

    #add(total: Expression): Expression {
        const name = sql`${this.names.next('u')}`
        this.#totals.push({ name, total })
        return name
    }

    total(make: (own: Expression) => Expression): Expression {
        return this.#add(make(this.own))
    }

    ofRow(part: Expression): Expression {
        const column = this.column(part)
        return this.#add(sql`(CASE WHEN ${this.own} IS NOT NULL THEN ${column} END)`)
    }

    isAnyMixed() {
        const { mixed } = this
        if (!mixed) return
        return this.#add(this.isRow ? sql`ismixed` : sql`max(${mixed})`)
    }

    /** The groups as a join of the rows around. */
    join(): Expression {
        const keys = this.#keys.map(({ name }) => name)
        const list = sql.join(
            [...keys, ...this.#totals.map(({ name, total }) => sql`${total} AS ${name}`)],
            ', '
        )
        // One read of the rows makes all groups. Without the `+`, SQLite first makes an index on them for this read
        const tests = this.parts.conditions.filter(({ key }) => !key).map(testOf)
        const rows = this.from(sql`+${allOf(tests)}`)
        const on = allOf(this.#keys.map(({ name, other }) => sql`${name} IS +${other}`))
        const groups = this.isRow
            ? sql`(SELECT ${list} FROM ${this.#firstRows(rows, keys)} WHERE place = 1)`
            : sql`(SELECT ${list} FROM ${rows} ${keys.length > 0 ? sql`GROUP BY ${sql.join(keys, ', ')}` : sql``})`
        return sql`LEFT JOIN ${groups} ON ${on}`
    }

    #firstRows(rows: Expression, keys: readonly Expression[]): Expression {
        const within = keys.length > 0 ? sql`PARTITION BY ${sql.join(keys, ', ')}` : sql``
        const order = rowOrder(this.parts, this.own, this.#tieName)
        const mixed = this.mixed ? sql`max(${this.mixed}) OVER (${within})` : sql`NULL`
        return sql`(SELECT *, ${mixed} AS ismixed,
            row_number() OVER (${within} ORDER BY ${this.own} IS NULL, ${order}) AS place FROM ${rows})`
    }
}

/** The totals of all lookups that read one set. Its text is made last, so it has all of them. */
class Together {
    readonly columns: NamedPart[] = []
    readonly totals: NamedPart[] = []

    constructor(readonly rows: RowSet) {}

    join(): Expression {
        // The limit makes SQLite compute each part one time for a row, not one time for each total that reads it
        const rows = sql`(SELECT ${partList(this.columns)} FROM ${this.rows.name} LIMIT -1)`
        return sql`LEFT JOIN (SELECT ${partList(this.totals)} FROM ${rows}) ON 1`
    }
}

/** A row outside of the conditions has no value, and a total does not count it. */
class OneOfAll extends Picked {
    constructor(
        parts: LookupParts,
        readonly all: Together
    ) {
        super(parts, all.columns, allOf(parts.conditions.map(testOf)))
    }

    total(make: (own: Expression) => Expression): Expression {
        const name = sql`${this.names.next('u')}`
        this.all.totals.push({ name, part: make(this.own) })
        return name
    }

    ofRow(): Expression {
        throw new Error('a sum has no parts of one row')
    }

    isAnyMixed() {
        const { mixed } = this
        return mixed && this.total(() => sql`max(${mixed})`)
    }
}

/** The currency that an amount has from its own row. One of the row around or of a param is the same for each row. */
const ownCode = ({ type, code }: SqlValue) =>
    type === 'money' && code && 'id' in code && !code.isParam && !code.isAround ? code : undefined

/** The value of the lookup, and what else a reader sees of it. */
function pickedValue(picked: Picked, { pick, value, id }: LookupParts, isRow: boolean): SqlValue {
    if (pick === 'count') {
        const count = picked.total(own => sql`count(${own})`)
        return { type: 'number', fragment: sql`coalesce(${count}, 0)` }
    }
    const { type, target, options, isShownText, code, shown, label } = value
    const inner = picked.isAnyMixed()
    const own = ownCode(value)
    if (pick === 'sum') {
        const sum = picked.total(name => sql`sum(${name})`)
        if (!own) return withBlank({ type, fragment: sum, code, isMixed: inner })
        const codeName = picked.column(own.fragment)
        const known = (name: Expression) => sql`CASE WHEN ${name} IS NOT NULL THEN ${codeName} END`
        // Amounts with no currency are apart from those with one, as in the totals
        const isApart = picked.total(name => {
            const isUnset = sql`(${name} IS NOT NULL AND ${codeName} IS NULL)`
            const [first, last] = [sql`min(${known(name)})`, sql`max(${known(name)})`]
            return sql`(${first} IS NOT ${last} OR (${first} IS NOT NULL AND max(${isUnset})))`
        })
        return withBlank({
            type,
            fragment: sum,
            isMixed: anyOf([isApart, inner]),
            code: {
                ...own,
                id,
                places: undefined,
                fragment: picked.total(name => sql`min(${known(name)})`),
            },
        })
    }
    const extreme = isRow
        ? picked.ofRow(value.fragment)
        : picked.total(name => (pick === 'max' ? sql`max(${name})` : sql`min(${name})`))
    const partOf = (part: SqlValue): SqlValue => ({
        ...part,
        stored: undefined,
        constant: undefined,
        fragment: picked.ofRow(part.fragment),
        code:
            part.code && 'id' in part.code
                ? { ...part.code, fragment: picked.ofRow(part.code.fragment) }
                : part.code,
    })
    return withBlank({
        type,
        target,
        options,
        isShownText,
        fragment: extreme,
        isMixed: inner,
        code: own ? { ...own, id, places: undefined, fragment: picked.ofRow(own.fragment) } : code,
        ...(shown && { shown: picked.ofRow(shown) }),
        ...(label && { label: (chosen?: string) => partOf(label(chosen)) }),
    })
}

/** Compiles a lookup for the rows of `computed`. Without it, all of the SQL is in the value itself. */
export function lookupValue(parts: LookupParts, computed: Computed | undefined): LookupValue {
    const { conditions, value, pick, valueReadsAround, rows, isShared } = parts
    const { shown, label } = value
    const isPick = pick !== 'count' && pick !== 'sum'
    const own = ownCode(value)
    const isRow = isPick && Boolean(own || shown || label)
    // One of two rows with one value: always the same one
    const tie = isPick ? (own?.fragment ?? shown) : undefined
    const unknown = anyOf(conditions.map(condition => condition.value.isUnknown))
    const isGrouped =
        !valueReadsAround && !unknown && conditions.every(one => one.key || !one.readsAround)
    if (computed && isGrouped && isShared) {
        const all = computed.keep(`together:${aliasText(rows.name)}`, () => {
            const made = new Together(rows)
            computed.join(() => made.join())
            return made
        })
        return { value: pickedValue(new OneOfAll(parts, all), parts, false) }
    }
    if (computed && isGrouped) {
        const groups = new Grouped(parts, isRow, tie)
        computed.join(() => groups.join())
        return { value: pickedValue(groups, parts, isRow) }
    }
    const put = computed?.step() ?? ((part: Expression) => part)
    const found = pickedValue(new Correlated(parts, put, tie), parts, isRow)
    if (!unknown) return { value: found }
    const where = allOf(conditions.map(testOf))
    const isUnknown = put(
        sql`(SELECT max(1) FROM ${rows.name} WHERE ${unknown} AND ${where} IS NULL)`
    )
    return { value: found, isUnknown }
}
