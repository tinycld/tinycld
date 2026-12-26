import type { FieldFilter } from '@tinycld/core/server/internal/reports/engine/sql/fragment'

// The server puts a filter beside the read rule, so an index can find the rows also when the rule hides some. The same test
// is beside the rows too: a filter only makes the read shorter, and one that the server would refuse is left out.

/** The server refuses a longer list, and a text of more than 64 KiB in UTF-8. */
export const MOST_IN_LIST = 100
const LONGEST_TEXT = 16 * 1024
/** The server takes 256 nodes in one `where`. A test has three nodes or less, and a long list has one more. */
const MOST_TESTS = 60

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

const testsIn = ({ values, start, end }: FieldFilter) =>
    (values ? Math.max(1, Math.ceil(values.length / MOST_IN_LIST)) : 0) +
    [start, end].filter(side => side !== undefined).length

/** The filters that make the read shorter, up to the limit of the server. */
export function usefulFilters(filters: readonly FieldFilter[]): FieldFilter[] {
    const kept: FieldFilter[] = []
    let count = 0
    for (const filter of filters) {
        const tests = testsIn(filter)
        const isPlain = [...(filter.values ?? []), filter.start, filter.end].every(isShort)
        if (tests === 0 || count + tests > MOST_TESTS || !isPlain) continue
        kept.push(filter)
        count += tests
    }
    return kept.every(filter => !filter.values && isWide(filter)) ? [] : kept
}
