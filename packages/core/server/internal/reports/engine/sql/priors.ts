import { FilterBudget, filterSets } from '@tinycld/core/server/internal/reports/engine/sql/filters'
import {
    type FieldFilter,
    type FieldValue,
    isFragment,
    MOST_PRIOR_ROWS,
    type Prior,
    type PriorFilter,
    type Statement,
    type Value,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

type Shape = Statement['shape']
type Table = Extract<Shape, { type: 'table' }>
/** The different values of one column. */
type Values = ReadonlySet<Value>

// A filter takes values and no column of the statement (G151 of FERROBASE-GAPS.md), so the ids of a joined collection are
// read first, in a statement of their own.

/** The filters of each read of a table. None: one read with no filter. */
export type FiltersOf = (table: Table) => FieldFilter[][]

function* tablesIn(shape: Shape): Iterable<Table> {
    if (shape.type === 'table') yield shape
    const textParts = shape.type === 'text' ? shape.parts : []
    const parts = shape.type === 'list' ? shape.items : textParts
    for (const part of parts) if (isFragment(part)) yield* tablesIn(part.shape)
}

const MOST_KEPT = 100
const NO_VALUES: Values = new Set()
const isGiven = (value: Value): value is FieldValue => value !== null

function columnsOf(rows: readonly object[]): readonly Values[] {
    const columns: Set<Value>[] = []
    for (const row of rows) {
        for (const [i, value] of Object.values(row).entries()) {
            const column = columns[i] ?? new Set()
            column.add(value)
            columns[i] = column
        }
    }
    return columns
}

/** The answer is larger than the memory of the call. */
const isTooLarge = (error: unknown) =>
    error instanceof Error && 'code' in error && error.code === 'too_many_rows'

/**
 * The statements that run before another one, so that it reads only the rows of a table that it needs. A join or an `IN` cannot
 * use an index of a table whose read rule hides rows, and values in the filter of the table can. The reads are of one
 * snapshot.
 */
export class Priors {
    /** By the key of the statement: its columns, or null when it did not run or has too many rows for a filter. */
    readonly #columns = new Map<number, readonly Values[] | null>()
    #keys = new WeakMap<Statement, number>()
    readonly #texts = new Map<string, number>()

    /**
     * Lets the answers go when there are many. A file of a report with many groups has statements with new values for each
     * window of its rows. Call it before the `load` of a statement, not during one.
     */
    trim() {
        if (this.#texts.size <= MOST_KEPT) return
        this.#keys = new WeakMap()
        this.#texts.clear()
        this.#columns.clear()
    }

    /**
     * One number for two statements that differ only in the names that the engine made. A statement can stand many times in the
     * ones after it, and there it is its number.
     */
    #keyOf(statement: Statement): number {
        const known = this.#keys.get(statement)
        if (known !== undefined) return known
        const names = new Map<string, number>()
        const text = JSON.stringify(statement, (key, value) => {
            if (key === 'prior') return [this.#keyOf(value.statement), value.column]
            if (key !== 'name') return value
            const name = names.get(value) ?? names.size
            names.set(value, name)
            return name
        })
        const number = this.#texts.get(text) ?? this.#texts.size
        this.#texts.set(text, number)
        this.#keys.set(statement, number)
        return number
    }

    /** Reads what the filters of the statement need. */
    async load(statement: Statement, run: (prior: Statement) => Promise<object[]>) {
        for (const { priors } of tablesIn(statement.shape)) {
            for (const { prior } of priors) {
                const key = this.#keyOf(prior.statement)
                if (this.#columns.has(key)) continue
                await this.load(prior.statement, run)
                this.#columns.set(key, this.#isGood(prior) ? await this.#read(prior, run) : null)
            }
        }
    }

    /** With no filter for its own rows, or with too many rows before the last link, it would read many rows for nothing. */
    #isGood({ base, inner }: Prior): boolean {
        if (inner && this.#columns.get(this.#keyOf(inner)) === null) return false
        return [...tablesIn(base.shape)].every(
            table => filterSets(this.filtersOf(table)).length > 0
        )
    }

    async #read({ statement }: Prior, run: (prior: Statement) => Promise<object[]>) {
        try {
            const rows = await run(statement)
            return rows.length > MOST_PRIOR_ROWS ? null : columnsOf(rows)
        } catch (error) {
            // The report does not need this answer: the statement after it then reads the whole table
            if (isTooLarge(error)) return null
            throw error
        }
    }

    /** The filters of the tables of one statement, which share its bound values. Each statement needs a new one. */
    reader(): FiltersOf {
        const budget = new FilterBudget()
        return table => budget.setsOf(this.filtersOf(table))
    }

    /** The filters of a table with the values of the statements before. */
    filtersOf({ filters, priors }: Table): FieldFilter[] {
        const found = priors.flatMap(({ field, prior, use }: PriorFilter): FieldFilter[] => {
            const columns = this.#columns.get(this.#keyOf(prior.statement))
            if (!columns) return []
            const values = columns[prior.column] ?? NO_VALUES
            if (use === 'values') return [{ field, values: [...values].filter(isGiven) }]
            return values.has(null) ? [] : [{ field, values: [] }]
        })
        return [...filters, ...found]
    }
}
