import type { Names } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import type { SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    alias,
    type Expression,
    type Name,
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
    readonly #known = new Map<string, { readonly value: SqlValue; readonly level: number }>()
    /** The last step that the value reads that is compiled now. */
    #level = 0

    constructor(readonly names: Names) {}

    /** Compiles a value one time. Each value that reads it comes after the steps that it reads. */
    keep(key: string, make: () => SqlValue): SqlValue {
        const outer = this.#level
        const known = this.#known.get(key)
        if (known) {
            this.#level = Math.max(outer, known.level)
            return known.value
        }
        this.#level = 0
        const value = make()
        this.#known.set(key, { value, level: this.#level })
        this.#level = Math.max(outer, this.#level)
        return value
    }

    /** As `keep`, with a step for the value. */
    once(key: string, make: () => SqlValue): SqlValue {
        return this.keep(key, () => {
            const { constant: _constant, ...value } = make()
            const name = this.names.next('c')
            this.#level += 1
            this.#items.push({ name, level: this.#level, fragment: value.fragment })
            return { ...value, fragment: sql`${name}` }
        })
    }

    /** The steps on top of `from`, and what the next one reads. */
    steps(from: Expression): { steps: Step[]; from: Expression } {
        const steps: Step[] = []
        let rows = from
        const last = Math.max(0, ...this.#items.map(item => item.level))
        for (let level = 1; level <= last; level += 1) {
            const computed = this.#items
                .filter(item => item.level === level)
                .map(item => sql`${item.fragment} AS ${item.name}`)
            const name = this.names.next('s')
            steps.push({ name, select: sql`SELECT *, ${sql.join(computed, ', ')} FROM ${rows}` })
            rows = sql`${name}`
        }
        return { steps, from: rows }
    }
}
