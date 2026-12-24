// The reads of `rule-reads.ts` on a list of rules, for a unit test with a fake database.

type Value = string | number | boolean | null | undefined
type Row = Readonly<Record<string, unknown>> & { readonly id: string }
interface Filter {
    readonly [key: string]: unknown
}

const compare = (a: Value, b: Value) => (a === b ? 0 : (a ?? '') < (b ?? '') ? -1 : 1)
const TESTS: Readonly<Record<string, (value: Value, given: never) => boolean>> = {
    _eq: (value, given: Value) => value === given,
    _neq: (value, given: Value) => value !== given,
    _in: (value, given: readonly Value[]) => given.includes(value),
    _lte: (value, given: Value) => compare(value, given) <= 0,
    _gte: (value, given: Value) => compare(value, given) >= 0,
    _gt: (value, given: Value) => compare(value, given) > 0,
}

function matches(row: Row, filter: Filter): boolean {
    return Object.entries(filter).every(([key, given]) => {
        if (key === '_and') return (given as Filter[]).every(part => matches(row, part))
        if (key === '_or') return (given as Filter[]).some(part => matches(row, part))
        return Object.entries(given as Filter).every(([name, limit]) => {
            const test = TESTS[name]
            if (test === undefined) throw new Error(`the fake database has no ${name}`)
            // The parts of `idPartsOf` start and end with an id of the full length, and an id of a test is short
            if (key === 'id' && /^(0+|Z+)$/.test(String(limit))) return true
            return test(row[key] as Value, limit as never)
        })
    })
}

const valueIn = (row: Row, field: string) =>
    (field === 'size' && !('size' in row) ? 1 : row[field]) as Value

interface Query {
    where?: Filter
    groupBy?: readonly string[]
    measures: readonly { fn: string; field?: string; as: string }[]
}

/** `rules` is asked at each read, because a test can change the list. A rule with no `size` is small. */
export function fakeRuleReads(rules: () => readonly Row[]) {
    return {
        async aggregate(_collection: string, { where = {}, groupBy = [], measures }: Query) {
            const groups = new Map<string, Row[]>()
            for (const row of rules().filter(row => matches(row, where))) {
                const key = JSON.stringify(groupBy.map(field => row[field]))
                groups.set(key, [...(groups.get(key) ?? []), row])
            }
            if (groupBy.length === 0 && groups.size === 0) groups.set('[]', [])
            return [...groups]
                .sort(([a], [b]) => compare(a, b))
                .map(([key, found]) => ({
                    group: JSON.parse(key),
                    values: Object.fromEntries(
                        measures.map(({ fn, field, as }) => {
                            if (field === undefined) return [as, found.length]
                            const sorted = found.map(row => valueIn(row, field)).sort(compare)
                            return [as, (fn === 'min' ? sorted[0] : sorted.at(-1)) ?? null]
                        })
                    ),
                }))
        },
    }
}
