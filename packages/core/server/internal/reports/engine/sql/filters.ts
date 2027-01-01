import {
    type FieldFilter,
    MOST_PRIOR_ROWS,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'

// The server puts a filter beside the read rule, so an index can find the rows also when the rule hides some. The same test
// is beside the rows too: a filter only makes the read shorter, and one that the server would refuse is left out.
// A filter takes values only (G151 of FERROBASE-GAPS.md), and none on a column with a read rule (G152).

/** The server refuses a longer list, and a text of more than 64 KiB in UTF-8. */
const MOST_IN_LIST = 100
const LONGEST_TEXT = 16 * 1024
/**
 * The server takes 256 nodes in one filter: each value, each field and each operator is one. A list of the most values has
 * 102, and the one around all tests is there too.
 */
const MOST_NODES_BESIDE = 150

const NARROW_MS = 100 * 24 * 60 * 60_000
const instantOf = (value: string | number) =>
    typeof value === 'number' ? value : Date.parse(value.slice(0, 10))

/**
 * All rows up to a day, or those of a year, are many rows of a table, and nothing here says how many. SQLite can read them with
 * an index in three times the time of a full read.
 */
export function isWide({ start, end }: Pick<FieldFilter, 'start' | 'end'>): boolean {
    if (end === undefined) return false
    return start === undefined || instantOf(end) - instantOf(start) > NARROW_MS
}

const isShort = (value: unknown) => typeof value !== 'string' || value.length <= LONGEST_TEXT

function nodesOf({ values, start, end }: FieldFilter) {
    const sides = [start, end].filter(side => side !== undefined).length
    // Two sides have an operator around them
    return (values ? 2 + values.length : 0) + 3 * sides + (sides === 2 ? 1 : 0)
}

const lengthOf = ({ values = [] }: FieldFilter) => values.length

function isTaken(filter: FieldFilter): boolean {
    const { values = [], start, end } = filter
    const isLong = values.length > MOST_PRIOR_ROWS
    return nodesOf(filter) > 0 && !isLong && [...values, start, end].every(isShort)
}

/**
 * The filters that make the read shorter, in the sizes that the server takes. Each set is one read of the table, and no row is in
 * two of them: only the longest list is in parts. No set: the table has no filter.
 */
export function filterSets(filters: readonly FieldFilter[]): FieldFilter[][] {
    const [longest, ...others] = filters
        .filter(isTaken)
        .toSorted((one, other) => lengthOf(other) - lengthOf(one))
    if (!longest) return []
    const beside: FieldFilter[] = []
    let nodes = 0
    for (const filter of others) {
        const isTooMuch = nodes + nodesOf(filter) > MOST_NODES_BESIDE
        if (lengthOf(filter) > MOST_IN_LIST || isTooMuch) continue
        beside.push(filter)
        nodes += nodesOf(filter)
    }
    if (!longest.values) return [longest, ...beside].every(isWide) ? [] : [[longest, ...beside]]
    const values = [...new Set(longest.values)]
    const count = Math.max(1, Math.ceil(values.length / MOST_IN_LIST))
    return Array.from({ length: count }, (_, i) => [
        { ...longest, values: values.slice(i * MOST_IN_LIST, (i + 1) * MOST_IN_LIST) },
        ...beside,
    ])
}

/** A statement can bind 32,766 values. The read rule has some for each table, and so have the formulas. */
export const MOST_IN_STATEMENT = 10_000

/** The filters of the tables of one statement. A table whose filters have too many values for the rest of it has none. */
export class FilterBudget {
    #left = MOST_IN_STATEMENT

    setsOf(filters: readonly FieldFilter[]): FieldFilter[][] {
        const sets = filterSets(filters)
        const cost = sets.flat().reduce((sum, filter) => sum + nodesOf(filter), 0)
        if (cost > this.#left) return []
        this.#left -= cost
        return sets
    }
}
