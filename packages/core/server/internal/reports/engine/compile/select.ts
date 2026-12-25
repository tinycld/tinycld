import type { Names } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import type { SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    alias,
    type Expression,
    type Name,
    nameOf,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

/** The name of the id of a row. */
export const ROW_ID = 'rid'

/** The columns of a SELECT, with their names. */
export class Select {
    readonly #items = new Map<string, Expression>()

    add(name: string, value: Expression): string {
        this.#items.set(name, value)
        return name
    }

    get names(): string[] {
        return [...this.#items.keys()]
    }

    get list(): Expression {
        return this.listOf(this.names)
    }

    /** These columns in this order, null for one that is not here: the parts of a union have the same columns. */
    listOf(names: readonly string[]): Expression {
        const nothing = sql`NULL`
        return sql.join(
            names.map(name => sql`${this.#items.get(name) ?? nothing} AS ${alias(name)}`),
            ', '
        )
    }
}

// SQLite joins 64 tables at most
const MOST_JOINS = 40

/** A step that all later values are computed after. */
interface Gate {
    readonly level: number
    readonly name: Name
    readonly select: (rows: Expression) => Expression
}

/**
 * The values that other values read. Each is computed one time, in a step after those that it reads itself: the text of a
 * value inside the text of each value that reads it would double with each column.
 */
export class Computed {
    readonly #items: {
        readonly name: Name
        readonly level: number
        readonly fragment: Expression
    }[] = []
    /** The text of a join is made with the steps: a later value can read one more column of it. */
    readonly #joins: { readonly level: number; readonly rows: () => Expression }[] = []
    readonly #filters: { readonly level: number; readonly test: Expression }[] = []
    readonly #gates: Gate[] = []
    readonly #known = new Map<string, { readonly value: unknown; readonly level: number }>()
    /** The last step that the value reads that is compiled now. */
    #level = 0
    /** Fewer rows go on after this step, so no value is computed before it. */
    #floor = 0

    constructor(
        readonly names: Names,
        /** The rows before the first step, when these names are theirs. */
        readonly own?: { readonly set: Name; readonly has: (name: Name) => boolean }
    ) {}

    /** Compiles a value one time. Each value that reads it comes after the steps that it reads. */
    keep<T>(key: string, make: () => T): T {
        const known = this.#known.get(key)
        if (known) {
            this.#level = Math.max(this.#level, known.level)
            return known.value as T
        }
        const { value, level } = this.track(make)
        this.#known.set(key, { value, level })
        return value
    }

    has(key: string) {
        return this.#known.has(key)
    }

    /** Compiles a value, and tells the last step that it reads. */
    track<T>(make: () => T): { value: T; level: number } {
        const outer = this.#level
        this.#level = this.#floor
        try {
            const value = make()
            return { value, level: this.#level }
        } finally {
            this.#level = Math.max(outer, this.#level)
        }
    }

    /** As `keep`, with a step for the value. */
    once(key: string, make: () => SqlValue): SqlValue {
        return this.keep(key, () => {
            const { constant: _constant, ...value } = make()
            const { fragment, isMixed, isUnknown, shown, code } = value
            const put = this.step()
            return {
                ...value,
                fragment: put(fragment),
                ...(isMixed && { isMixed: put(isMixed) }),
                ...(isUnknown && { isUnknown: put(isUnknown) }),
                ...(shown && { shown: put(shown) }),
                ...(code &&
                    'id' in code &&
                    !code.isParam && { code: { ...code, fragment: put(code.fragment) } }),
            }
        })
    }

    /** One step for the parts of the value that is compiled now. */
    step(): (part: Expression) => Expression {
        let level: number | undefined
        return part => {
            // A name is computed already
            if (nameOf(part)) return part
            if (level === undefined) {
                this.#level += 1
                level = this.#level
            }
            const name = this.names.next('c')
            this.#items.push({ name, level, fragment: part })
            return sql`${name}`
        }
    }

    /** Adds columns to each row: `LEFT JOIN … ON …`, with one row at most for each of them. */
    join(rows: () => Expression) {
        this.#level += 1
        this.#joins.push({ level: this.#level, rows })
    }

    get #last() {
        const levels = [...this.#items, ...this.#joins].map(({ level }) => level)
        return Math.max(this.#floor, ...levels)
    }

    /** Only the rows with this condition go on. `level` is the last step that it reads. */
    filter(test: Expression, level = this.#last) {
        this.#filters.push({ level, test })
        this.#floor = level
    }

    /** `select` makes one step of all that is compiled up to now. What comes later is computed on its rows. */
    gate(name: Name, select: Gate['select']) {
        const level = this.#last + 1
        this.#gates.push({ name, select, level })
        this.#floor = level
    }

    /** The set or the gate that has the value. `level`: of `track`. A step between them is no good place to read it. */
    setOf(name: Name, level: number): Name | undefined {
        const gate = this.#gates.at(-1)
        if (gate && level <= gate.level) return gate.name
        return this.own?.has(name) ? this.own.set : this.names.setOf(name)
    }

    /** How many columns the steps add to the rows. */
    get width() {
        return this.#items.length
    }

    /** The steps on top of `from`, and what the next one reads. */
    steps(from: Expression): { steps: Step[]; from: Expression; where: Expression } {
        const steps: Step[] = []
        const last = this.#last
        let rows = from
        const push = (select: Expression, name = this.names.next('s')) => {
            steps.push({ name, select })
            rows = sql`${name}`
        }
        const testOf = (level: number) => {
            const tests = this.#filters.filter(one => one.level === level).map(({ test }) => test)
            return tests.length > 0 ? sql.join(tests, ' AND ') : sql`1`
        }
        const joined = (joins: readonly { rows: () => Expression }[]) =>
            joins.reduce((all, join) => sql`${all} ${join.rows()}`, rows)
        for (let level = 1; level <= last; level += 1) {
            const where = testOf(level - 1)
            const gate = this.#gates.find(one => one.level === level)
            if (gate) {
                push(gate.select(sql`${rows} WHERE ${where}`), gate.name)
                continue
            }
            const joins = this.#joins.filter(join => join.level === level)
            while (joins.length > MOST_JOINS) {
                push(sql`SELECT * FROM ${joined(joins.splice(0, MOST_JOINS))}`)
            }
            const computed = this.#items
                .filter(item => item.level === level)
                .map(item => sql`${item.fragment} AS ${item.name}`)
            const list = sql.join([sql`*`, ...computed], ', ')
            push(sql`SELECT ${list} FROM ${joined(joins)} WHERE ${where}`)
        }
        return { steps, from: rows, where: testOf(last) }
    }
}
