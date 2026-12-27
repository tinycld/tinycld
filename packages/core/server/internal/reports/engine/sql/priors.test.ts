import { DatabaseSync } from 'node:sqlite'
import {
    FilterBudget,
    filterSets,
    MOST_IN_STATEMENT,
} from '@tinycld/core/server/internal/reports/engine/sql/filters'
import {
    type FieldFilter,
    type FieldValue,
    field,
    MOST_PRIOR_ROWS,
    type PriorFilter,
    type Rows,
    rowsSql,
    storedStatement,
    table,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { Priors } from '@tinycld/core/server/internal/reports/engine/sql/priors'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { describe, expect, test } from 'vitest'

function makeDatabase(meals: readonly (string | null)[]) {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE zoo_meals (id TEXT, pen TEXT); CREATE TABLE zoo_pens (id TEXT)')
    const add = db.prepare('INSERT INTO zoo_meals VALUES (?, ?)')
    for (const [i, pen] of meals.entries()) add.run(`m${i}`, pen)
    for (const pen of ['p1', 'p2', 'p3']) db.prepare('INSERT INTO zoo_pens VALUES (?)').run(pen)
    return db
}

const readOf = (base: Rows) =>
    storedStatement(
        rowsSql`SELECT ${field('zoo/meals', 'id')} AS c0, ${field('zoo/meals', 'pen')} AS c1 FROM ${base}`
    )
const base = rowsSql`${table('zoo/meals', [{ field: 'id', start: 'm' }])}`
const meals = readOf(base)
const ofPen: PriorFilter = {
    field: 'id',
    prior: { statement: meals, column: 1, base },
    use: 'values',
}
const pens = (...priors: PriorFilter[]) =>
    storedStatement(
        rowsSql`SELECT ${field('zoo/pens', 'id')} AS id FROM ${table('zoo/pens', [], priors)}`
    )

async function filtersOf(rows: readonly object[], prior: PriorFilter) {
    const priors = new Priors()
    const { shape } = table('zoo/pens', [], [prior])
    if (shape.type !== 'table') throw new Error('no table')
    await priors.load(pens(prior), async () => [...rows])
    return priors.filtersOf(shape)
}

test('a table has only the rows that the statement before names, in the column that it says', async () => {
    const read = nodeRead(makeDatabase(['p1', null, 'p3', 'p3', 'gone']))
    expect(await read.all(pens(ofPen), { timeoutMs: 1000 })).toEqual([{ id: 'p1' }, { id: 'p3' }])
})

test('a row that the reader cannot see names no row', async () => {
    const read = nodeRead(makeDatabase(['p1', 'p2']), { 'zoo/meals': ['m1'] })
    expect(await read.all(pens(ofPen), { timeoutMs: 1000 })).toEqual([{ id: 'p2' }])
})

test('a statement that two tables need runs one time', async () => {
    const seen: unknown[] = []
    const priors = new Priors()
    const run = async (statement: unknown) => {
        seen.push(statement)
        return []
    }
    await priors.load(pens(ofPen, { ...ofPen }), run)
    await priors.load(pens(ofPen), run)
    expect(seen).toEqual([meals])
})

test('more rows than a filter is good for give no filter, and the answer is whole', async () => {
    const row = { c0: 'm', c1: 'p1' }
    expect(await filtersOf(Array(MOST_PRIOR_ROWS).fill(row), ofPen)).toEqual([
        { field: 'id', values: ['p1'] },
    ])
    expect(await filtersOf(Array(MOST_PRIOR_ROWS + 1).fill(row), ofPen)).toEqual([])
    const { read } = observed(nodeRead(makeDatabase(Array(MOST_PRIOR_ROWS + 1).fill('p1'))))
    expect(await read.all(pens(ofPen), { timeoutMs: 1000 })).toHaveLength(3)
})

describe('a statement that would read many rows for nothing does not run', () => {
    /** The statements that ran, each with `count` rows. */
    async function ranOf(count: number, ...priors: PriorFilter[]) {
        const ran: unknown[] = []
        await new Priors().load(pens(...priors), async statement => {
            ran.push(statement)
            return Array(count).fill({ c0: 'm', c1: 'p1' })
        })
        return ran
    }

    test('one whose own rows have no filter', async () => {
        const all = rowsSql`${table('zoo/meals')}`
        const prior = { statement: readOf(all), column: 1, base: all }
        expect(await ranOf(1, { ...ofPen, prior })).toEqual([])
    })

    test('one with a link more than a statement with too many rows', async () => {
        // Its table of the link needs the statement with one link less
        const from = rowsSql`${base} JOIN ${table('zoo/pens', [], [ofPen])}`
        const further = { statement: readOf(from), column: 0, base, inner: meals }
        const filter = { ...ofPen, prior: further }
        expect(await ranOf(1, filter)).toEqual([meals, further.statement])
        expect(await ranOf(MOST_PRIOR_ROWS + 1, filter)).toEqual([meals])
    })
})

test('an answer that is too large gives no filter, and another error is an error', async () => {
    const load = async (code: string) => {
        const priors = new Priors()
        await priors.load(pens(ofPen), async () => {
            throw Object.assign(new Error('refused'), { code })
        })
        const { shape } = table('zoo/pens', [], [ofPen])
        return shape.type === 'table' && priors.filtersOf(shape)
    }
    expect(await load('too_many_rows')).toEqual([])
    await expect(load('storage')).rejects.toThrow('refused')
})

describe('a table for the blank values', () => {
    const blank: PriorFilter = { ...ofPen, use: 'blank' }

    test('has no row when no value is blank', async () => {
        expect(await filtersOf([{ c0: 'm', c1: 'p1' }], blank)).toEqual([
            { field: 'id', values: [] },
        ])
        const read = nodeRead(makeDatabase(['p1']))
        expect(await read.all(pens(blank), { timeoutMs: 1000 })).toEqual([])
    })

    test('has all rows when one value is blank', async () => {
        const read = nodeRead(makeDatabase(['p1', null]))
        expect(await read.all(pens(blank), { timeoutMs: 1000 })).toHaveLength(3)
    })
})

describe('the filters that the server takes', () => {
    const texts = (count: number): FieldValue[] => Array.from({ length: count }, (_, i) => `v${i}`)
    const list = (count: number, name = 'pen'): FieldFilter => ({
        field: name,
        values: texts(count),
    })

    test('a long list is in parts of a hundred, each value in one part', () => {
        const sets = filterSets([list(MOST_PRIOR_ROWS), { ...list(3), field: 'kind' }])
        expect(sets).toHaveLength(MOST_PRIOR_ROWS / 100)
        expect(sets.every(([part]) => part?.values?.length === 100)).toBe(true)
        expect(sets.flatMap(([part]) => part?.values ?? [])).toEqual(texts(MOST_PRIOR_ROWS))
        expect(sets.every(([, kind]) => kind?.values?.length === 3)).toBe(true)
        expect(filterSets([list(MOST_PRIOR_ROWS + 1)])).toEqual([])
    })

    test('a value that is there two times is in one part only', () => {
        const values = [...texts(100), ...texts(100)]
        expect(filterSets([{ field: 'pen', values }])).toEqual([[list(100)]])
    })

    test('no values give one read with no row', () => {
        expect(filterSets([list(0)])).toEqual([[list(0)]])
    })

    test('what goes above the limit of one filter is left out', () => {
        const second = list(100, 'kind')
        expect(filterSets([list(100), second, list(100, 'other')])).toEqual([[list(100), second]])
    })

    test('many ranges beside a full list stay in the limit', async () => {
        const db = new DatabaseSync(':memory:')
        db.exec('CREATE TABLE zoo_pens (id TEXT, pen TEXT, kind TEXT, day TEXT)')
        const day = { field: 'day', start: '2025-01-01', end: '2025-02-01' }
        const filters = [list(100), list(100, 'kind'), ...Array(30).fill(day)]
        const all = storedStatement(rowsSql`SELECT id FROM ${table('zoo/pens', filters)}`)
        // The read of the tests refuses a filter as the server does
        expect(await nodeRead(db).all(all, { timeoutMs: 1000 })).toEqual([])
    })

    test('a table that goes above the values of one statement has no filter', () => {
        const budget = new FilterBudget()
        const most = [list(MOST_PRIOR_ROWS)]
        const counts = Array.from({ length: 6 }, () => budget.setsOf(most).length)
        const inBudget = Math.floor(MOST_IN_STATEMENT / (MOST_PRIOR_ROWS * 1.02))
        expect(counts.filter(count => count > 0)).toHaveLength(inBudget)
        expect(budget.setsOf([list(1)])).toEqual([[list(1)]])
    })

    test('a text that the server refuses leaves the filter out', () => {
        expect(filterSets([{ field: 'pen', values: ['x'.repeat(70_000)] }])).toEqual([])
    })

    test('a range of many days is there only beside another filter', () => {
        const year = { field: 'day', start: '2025-01-01', end: '2026-01-01' }
        const month = { field: 'day', start: '2025-01-01', end: '2025-02-01' }
        expect(filterSets([year])).toEqual([])
        expect(filterSets([{ field: 'day', end: '2026-01-01' }])).toEqual([])
        expect(filterSets([month])).toEqual([[month]])
        expect(filterSets([year, list(1)])).toEqual([[list(1), year]])
    })
})
