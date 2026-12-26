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
type Row = readonly Value[]

function* filtersIn(shape: Shape): Iterable<PriorFilter> {
    if (shape.type === 'table') yield* shape.priors
    const parts = shape.type === 'list' ? shape.items : shape.type === 'text' ? shape.parts : []
    for (const part of parts) if (isFragment(part)) yield* filtersIn(part.shape)
}

/** One text for two statements that differ only in the names that the engine made. */
function keyOf(statement: Statement): string {
    const names = new Map<string, number>()
    return JSON.stringify(statement, (key, value) => {
        if (key !== 'name') return value
        const known = names.get(value) ?? names.size
        names.set(value, known)
        return known
    })
}

/**
 * The statements that run before another one, so that it reads only the rows of a table that it needs. A join or an `IN` cannot
 * use an index of a table whose read rule hides rows, and values in the filter of the table can. The reads are of one
 * snapshot.
 */
export class Priors {
    /** By the text of the statement: its rows, or null when it has more rows than a filter is good for. */
    readonly #rows = new Map<string, readonly Row[] | null>()
    readonly #keys = new WeakMap<Statement, string>()

    #keyOf(statement: Statement): string {
        const key = this.#keys.get(statement) ?? keyOf(statement)
        this.#keys.set(statement, key)
        return key
    }

    /** Reads what the filters of the statement need. */
    async load(statement: Statement, run: (prior: Statement) => Promise<object[]>) {
        for (const { prior } of filtersIn(statement.shape)) {
            const key = this.#keyOf(prior.statement)
            if (this.#rows.has(key)) continue
            await this.load(prior.statement, run)
            const rows = await run(prior.statement)
            const isLong = rows.length > MOST_PRIOR_ROWS
            this.#rows.set(key, isLong ? null : rows.map(row => Object.values(row)))
        }
    }

    #valuesOf({ statement, column }: Prior): readonly Value[] | undefined {
        const rows = this.#rows.get(this.#keyOf(statement))
        return rows?.map(row => row[column] ?? null)
    }

    /** The filters of a table with the values of the statements before. One with too many values is left out. */
    filtersOf({ filters, priors }: Extract<Shape, { type: 'table' }>): FieldFilter[] {
        const found = priors.flatMap(({ field, prior, use }): FieldFilter[] => {
            const values = this.#valuesOf(prior)
            if (!values) return []
            const isGiven = (value: Value): value is FieldValue => value !== null
            if (use === 'values') return [{ field, values: [...new Set(values.filter(isGiven))] }]
            return values.every(isGiven) ? [{ field, values: [] }] : []
        })
        return [...filters, ...found]
    }
}
