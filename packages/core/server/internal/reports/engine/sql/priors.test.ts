import { DatabaseSync } from 'node:sqlite'
import {
    MOST_IN_LIST,
    usefulFilters,
} from '@tinycld/core/server/internal/reports/engine/sql/filters'
import {
    type FieldFilter,
    type FieldValue,
    field,
    MOST_PRIOR_ROWS,
    type PriorFilter,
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

const meals = storedStatement(
    rowsSql`SELECT ${field('zoo/meals', 'id')} AS c0, ${field('zoo/meals', 'pen')} AS c1 FROM ${table('zoo/meals')}`
)
const ofPen: PriorFilter = { field: 'id', prior: { statement: meals, column: 1 }, use: 'values' }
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

    test('a list of the most rows is there', () => {
        expect(usefulFilters([list(MOST_PRIOR_ROWS)])).toHaveLength(1)
    })

    test('what goes above the limit of one filter is left out', () => {
        const most = list(MOST_PRIOR_ROWS)
        const small = list(MOST_IN_LIST, 'kind')
        expect(usefulFilters([most, { ...most, field: 'other' }, small])).toEqual([most, small])
    })

    test('a text that the server refuses leaves the filter out', () => {
        expect(usefulFilters([{ field: 'pen', values: ['x'.repeat(70_000)] }])).toEqual([])
    })

    test('a range of many days is there only beside another filter', () => {
        const year = { field: 'day', start: '2025-01-01', end: '2026-01-01' }
        const month = { field: 'day', start: '2025-01-01', end: '2025-02-01' }
        expect(usefulFilters([year])).toEqual([])
        expect(usefulFilters([{ field: 'day', end: '2026-01-01' }])).toEqual([])
        expect(usefulFilters([month])).toEqual([month])
        expect(usefulFilters([year, list(1)])).toEqual([year, list(1)])
    })
})
