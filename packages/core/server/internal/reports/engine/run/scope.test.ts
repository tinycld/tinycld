import { DatabaseSync } from 'node:sqlite'
import { type RunInput, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import {
    wholeFile,
    wholeRun,
} from '@tinycld/core/server/internal/reports/engine/testing/whole-file'
import type {
    ReportReader,
    ReportSource,
    SourceCondition,
} from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import { beforeAll, describe, expect, test } from 'vitest'

// The conditions of `scope`: each read of the source has them, wherever the report reads it.

const SCHEMA = `
    CREATE TABLE zoo_pens (id TEXT PRIMARY KEY, name TEXT, farm TEXT) STRICT;
    CREATE TABLE zoo_meals (id TEXT PRIMARY KEY, pen TEXT, day TEXT, grams INTEGER, farm TEXT, isDone INTEGER) STRICT;
    CREATE TABLE zoo_snacks (id TEXT PRIMARY KEY, grams INTEGER, farm TEXT) STRICT;
    INSERT INTO zoo_pens VALUES ('p1', 'North', 'f1'), ('p2', 'South', 'f2'), ('p3', 'Empty', 'f1'), ('p4', 'Other', 'f2'),
        ('p5', 'Lost', ''), ('p6', 'Null', NULL);
    INSERT INTO zoo_meals VALUES ('m1', 'p1', '2026-03-01', 1, 'f1', 1), ('m2', 'p2', '2026-03-02', 20, 'f2', 0),
        ('m3', 'p2', '2026-03-03', 300, 'f1', 0), ('m4', 'p5', '2026-03-04', 4000, '', 1);
    INSERT INTO zoo_snacks VALUES ('s1', 50000, 'f1'), ('s2', 600000, 'f2');
`

type Scope = ReportSource['scope']
/** A package that forgets that the query can have no such key. */
const ofFarm: Scope = ({ farm }) => [{ field: 'farm', equals: farm }] as SourceCondition[]

const farm = { key: 'farm', label: 'Farm', type: 'text' } as const
const grams = {
    key: 'grams',
    label: 'Grams',
    type: 'number',
    aggregates: ['sum', 'count'],
} as const

const meals = (scope?: Scope): ReportSource => ({
    key: 'zoo.meals',
    label: 'Meals',
    reads: { collection: 'zoo/meals' },
    fields: [
        { key: 'day', label: 'Day', type: 'date', textDay: true },
        { key: 'isDone', label: 'Done', type: 'bool' },
        grams,
        farm,
    ],
    links: [{ key: 'pen', label: 'Pen', target: 'zoo.pens', cardinality: 'toOne', field: 'pen' }],
    ...(scope && { scope }),
})
const pens = (scope?: Scope): ReportSource => ({
    key: 'zoo.pens',
    label: 'Pens',
    reads: { collection: 'zoo/pens' },
    fields: [{ key: 'name', label: 'Name', type: 'text' }, farm],
    links: [
        {
            key: 'meals',
            label: 'Meals',
            target: 'zoo.meals',
            cardinality: 'toMany',
            backField: 'pen',
        },
    ],
    ...(scope && { scope }),
})
/** The rows of two collections. The first one has its farm in a column, the second one a constant. */
const food = (scope?: Scope): ReportSource => ({
    key: 'zoo.food',
    label: 'Food',
    reads: {
        parts: [
            { collection: 'zoo/meals', columns: { grams: 'grams', farm: 'farm' } },
            { collection: 'zoo/snacks', columns: { grams: 'grams' }, values: { farm: 'f2' } },
        ],
    },
    fields: [grams, farm],
    links: [],
    ...(scope && { scope }),
})

let db: DatabaseSync
beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
})

const NO_SCOPE = [meals(), pens(), food()]
type Query = Record<string, string>

async function run(
    spec: object,
    entries: ReportSource[],
    query: Query,
    params: Record<string, unknown> = {},
    on = db
): Promise<ResultRow[]> {
    return (await resultOf(spec, entries, query, params, on)).rows
}

/** The report that a drill opens. */
const TARGET = 'zoo.by_farm'
const SHIPPED = new Map([[TARGET, [{ id: 'day', type: 'date', label: 'Day' } as const]]])

async function resultOf(
    spec: object,
    entries: ReportSource[],
    query: Query,
    params: Record<string, unknown> = {},
    on = db
): Promise<RunResult> {
    const sources = buildSources(entries, null)
    expect(sources.problems).toEqual({})
    const loaded = loadSpec({ version: 4, ...spec }, sources.sources, SHIPPED)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const input: RunInput = {
        spec: loaded.spec,
        params,
        options: { today: '2026-03-15' },
        reader: { query } as ReportReader,
        reading: nodeRead(on),
        sources,
        drillTargets: async () => new Map([[TARGET, { reportId: 'r1', title: 'By farm' }]]),
    }
    const result = await runReport(input)
    // A file has statements of its own, with the same conditions
    expect((await wholeFile(input)).result).toEqual(await wholeRun(input))
    return result
}

const field = (name: string) => ({ path: [{ field: name }] })
const day = { id: 'day', ...field('day') }
const pen = { id: 'pen', path: [{ link: 'pen' }] }
const sum = { id: 'grams', ...field('grams'), aggregate: 'sum' }
const ofMeals = (rest: object) => ({ source: 'zoo.meals', noTotal: true, ...rest })

/** The rows as the values of one column. */
const valuesOf = (rows: ResultRow[], id: string) => rows.map(({ cells }) => cells[id])

describe('the source of the report', () => {
    const spec = ofMeals({ columns: [day, sum], sort: [{ col: 'day' }] })
    const gramsOf = async (scope: Scope, query: Query) =>
        valuesOf(await run(spec, [meals(scope), pens(), food()], query), 'grams')

    test('has only the rows of the query', async () => {
        expect(await gramsOf(ofFarm, { farm: 'f1' })).toEqual([1, 300])
        expect(await gramsOf(ofFarm, { farm: 'f2' })).toEqual([20])
        expect(await gramsOf(undefined, { farm: 'f2' })).toEqual([1, 20, 300, 4000])
    })

    test.each<[string, Query]>([
        ['a wrong value', { farm: 'f9' }],
        ['no value', {}],
        ['an empty value, as a row has it', { farm: '' }],
    ])('has no row for %s', async (_name, query) => {
        expect(await gramsOf(ofFarm, query)).toEqual([])
    })

    test('has no row when the package gives no condition', async () => {
        expect(await gramsOf(() => [], { farm: 'f1' })).toEqual([])
    })

    test('has no row for a number that is none', async () => {
        const ofGrams: Scope = ({ grams }) => [{ field: 'grams', equals: Number(grams) }]
        expect(await gramsOf(ofGrams, { grams: '20' })).toEqual([20])
        const wrong: Query[] = [{}, { grams: 'abc' }, { grams: '' }, { grams: 'Infinity' }]
        for (const query of wrong) {
            expect(await gramsOf(ofGrams, query), JSON.stringify(query)).toEqual([])
        }
    })

    // `Number('')` is 0, so the engine cannot tell an empty query from a 0
    test('a package that tests the text first has no row for an empty one', async () => {
        const on = new DatabaseSync(':memory:')
        on.exec(SCHEMA)
        on.exec("INSERT INTO zoo_meals VALUES ('m0', NULL, '2026-03-05', 0, 'f1', 0)")
        const tested: Scope = ({ grams }) =>
            grams ? [{ field: 'grams', equals: Number(grams) }] : []
        const found = async (query: Query) =>
            valuesOf(await run(spec, [meals(tested), pens(), food()], query, {}, on), 'grams')
        expect(await found({ grams: '0' })).toEqual([0])
        expect(await found({ grams: '' })).toEqual([])
        expect(await found({})).toEqual([])
    })

    test('has all the conditions', async () => {
        const both: Scope = ({ farm = '' }) => [
            { field: 'farm', equals: farm },
            { field: 'isDone', equals: true },
        ]
        expect(await gramsOf(both, { farm: 'f1' })).toEqual([1])
        expect(await gramsOf(() => [{ field: 'isDone', equals: false }], {})).toEqual([20, 300])
        expect(await gramsOf(() => [{ field: 'day', equals: '2026-03-02' }], {})).toEqual([20])
        expect(await gramsOf(() => [{ field: 'id', equals: 'm3' }], {})).toEqual([300])
        expect(await gramsOf(() => [{ field: 'grams', equals: 300 }], {})).toEqual([300])
    })

    // A value of the query is always a text
    test('finds a number by its text', async () => {
        const asText: Scope = ({ grams = '' }) => [{ field: 'grams', equals: grams }]
        expect(await gramsOf(asText, { grams: '20' })).toEqual([20])
        expect(await gramsOf(asText, { grams: 'x' })).toEqual([])
    })

    test('a field that the source does not have is an error of the package', async () => {
        const wrong: Scope = () => [{ field: 'nope', equals: 'f1' }]
        await expect(gramsOf(wrong, {})).rejects.toThrow('nope')
    })

    test('has them in each part of a union', async () => {
        const all = { source: 'zoo.food', noTotal: true, columns: [sum], sort: [{ col: 'grams' }] }
        const of = async (query: Query) =>
            valuesOf(await run(all, [meals(), pens(), food(ofFarm)], query), 'grams')
        expect(await of({ farm: 'f1' })).toEqual([1, 300])
        expect(await of({ farm: 'f2' })).toEqual([20, 50000, 600000])
        expect(await of({})).toEqual([])
    })
})

describe('another read of the source', () => {
    const scoped = [meals(), pens(ofFarm), food()]
    const scopedMeals = [meals(ofFarm), pens(), food()]

    test('a link shows a record outside of the query as a hidden one', async () => {
        const spec = ofMeals({ columns: [day, pen], sort: [{ col: 'day' }] })
        const shown = async (query: Query) => valuesOf(await run(spec, scoped, query), 'pen@label')
        expect(await shown({ farm: 'f1' })).toEqual(['North', null, null, null])
        expect(await shown({ farm: 'f2' })).toEqual([null, 'South', 'South', null])
        expect(await shown({})).toEqual([null, null, null, null])
    })

    test('a link to more than one record finds only those of the query', async () => {
        const spec = {
            source: 'zoo.pens',
            noTotal: true,
            columns: [{ id: 'name', ...field('name') }],
            sort: [{ col: 'name' }],
            filter: { op: 'exists', link: [{ link: 'meals' }] },
        }
        const names = async (query: Query) => valuesOf(await run(spec, scopedMeals, query), 'name')
        expect(await names({ farm: 'f2' })).toEqual(['South'])
        expect(await names({ farm: 'f1' })).toEqual(['North', 'South'])
        expect(await names({})).toEqual([])
    })

    const total = (source: string, where?: object) => ({
        id: 'total',
        formula: {
            op: 'lookup',
            source,
            value: field('grams'),
            pick: 'sum',
            ...(where && { where }),
        },
    })
    const byPen = {
        op: 'eq',
        args: [{ path: [{ link: 'pen' }] }, { outer: [{ field: 'id' }] }],
    }
    test.each<[string, object | undefined, unknown[]]>([
        ['with no where', undefined, [301, 301]],
        ['with the row as its key', byPen, [1, 300]],
    ])('a lookup %s', async (_name, where, expected) => {
        const spec = {
            source: 'zoo.pens',
            noTotal: true,
            columns: [{ id: 'name', ...field('name') }, total('zoo.meals', where)],
            filter: { op: 'in', args: [field('name'), { value: ['North', 'South'] }] },
            sort: [{ col: 'name' }],
        }
        const totals = async (query: Query) =>
            valuesOf(await run(spec, scopedMeals, query), 'total')
        expect(await totals({ farm: 'f1' })).toEqual(expected)
        // A lookup that finds nothing
        const nothing = await totals({ farm: 'f9' })
        expect(await totals({})).toEqual(nothing)
        expect(nothing.every(value => value === null || value === 0)).toBe(true)
    })

    test('a group that is filled from the source', async () => {
        const spec = ofMeals({
            columns: [pen, sum],
            groups: [{ id: 'g', col: 'pen', fill: {} }],
        })
        const shown = async (query: Query) =>
            (await run(spec, scoped, query)).map(({ label }) => label).sort()
        expect(await shown({ farm: 'f1' })).toEqual(['(none)', 'Empty', 'North'])
        expect(await shown({})).toEqual(['(none)'])
    })

    test('an opening row', async () => {
        const spec = ofMeals({
            columns: [pen, day, sum],
            groups: [
                {
                    id: 'g',
                    col: 'pen',
                    open: true,
                    opening: {
                        label: 'Start',
                        cells: { grams: { op: 'sum', args: [field('grams')] } },
                    },
                },
            ],
            filter: { op: 'gte', args: [field('day'), { value: '2026-03-01' }] },
        })
        const starts = async (query: Query) =>
            (await run(spec, scopedMeals, query))
                .filter(({ kind }) => kind === 'opening')
                .map(({ cells }) => cells.grams)
        expect(await starts({ farm: 'f2' })).toEqual([20])
        expect(await starts({})).toEqual([])
    })

    test('the groups that a param picks', async () => {
        const spec = ofMeals({
            params: [
                {
                    id: 'pens',
                    type: 'choice',
                    label: 'Pens',
                    multiple: true,
                    optionsFrom: {
                        source: 'zoo.pens',
                        value: [{ field: 'id' }],
                        label: [{ field: 'name' }],
                        group: [{ field: 'farm' }],
                    },
                },
            ],
            columns: [day, sum],
            sort: [{ col: 'day' }],
            filter: { op: 'in', args: [{ path: [{ link: 'pen' }] }, { param: 'pens' }] },
        })
        const picked = async (query: Query) => {
            const params = { pens: [{ group: 'f1' }, { group: 'f2' }] }
            return valuesOf(await run(spec, scoped, query, params), 'grams')
        }
        expect(await picked({ farm: 'f2' })).toEqual([20, 300])
        expect(await picked({})).toEqual([])
    })
})

// The farm f9 has one meal, and the square of its grams is too large: a read of that meal would stop the report
describe('pivots, statements, child rows and drills', () => {
    const scoped = [meals(), pens(ofFarm), food()]
    const scopedMeals = [meals(ofFarm), pens(), food()]
    const isDone = { id: 'isDone', ...field('isDone') }
    const farmName = { id: 'farm', ...field('farm') }
    const square = {
        id: 'square',
        formula: { op: 'mul', args: [field('grams'), field('grams')] },
        aggregate: 'sum',
    }
    let on: DatabaseSync
    beforeAll(() => {
        on = new DatabaseSync(':memory:')
        on.exec(SCHEMA)
        on.exec("INSERT INTO zoo_meals VALUES ('m9', 'p1', '2026-03-05', 4000000000, 'f9', 1)")
    })

    const pivot = (path: object[]) =>
        ofMeals({
            columns: [isDone, sum, square],
            groups: [{ id: 'g', col: 'isDone' }],
            pivot: { path, cell: 'grams' },
        })
    /** The headings of the columns of the pivot, and the cells of each group. */
    const pivotOf = async (path: object[], entries: ReportSource[], query: Query) => {
        const { columns, rows } = await resultOf(pivot(path), entries, query, {}, on)
        const own = columns.filter(({ id }) => id.startsWith('grams.p'))
        return {
            headings: own.map(({ label }) => label),
            cells: rows.map(({ cells }) => own.map(({ id }) => cells[id])),
        }
    }

    test('the columns and the cells of a pivot', async () => {
        const byFarm = (query: Query) => pivotOf([{ field: 'farm' }], scopedMeals, query)
        expect(await byFarm({ farm: 'f1' })).toEqual({ headings: ['f1'], cells: [[300], [1]] })
        expect(await byFarm({ farm: 'f2' })).toEqual({ headings: ['f2'], cells: [[20]] })
        expect(await byFarm({})).toEqual({ headings: [], cells: [] })
        await expect(byFarm({ farm: 'f9' })).rejects.toThrow()
    })

    test('the labels of a pivot over a link', async () => {
        const spec = [{ link: 'pen' }]
        const entries = [meals(ofFarm), pens(ofFarm), food()]
        expect(await pivotOf(spec, entries, { farm: 'f1' })).toEqual({
            headings: ['North', '(none)'],
            cells: [
                [0, 300],
                [1, 0],
            ],
        })
    })

    test('the sections, the lines and their lookups of a statement', async () => {
        const squares = { ...square.formula }
        const all = { op: 'lookup', source: 'zoo.meals', value: squares, pick: 'sum' }
        const spec = ofMeals({
            columns: [farmName, sum],
            groups: [{ id: 'g', col: 'farm' }],
            layout: [
                { section: 'one', title: 'One', key: 'f1' },
                { section: 'two', title: 'Two', key: 'f2' },
                {
                    row: 'both',
                    label: 'Both',
                    formula: { op: 'add', args: [{ subtotal: 'one' }, { subtotal: 'two' }] },
                },
                { row: 'all', label: 'All', formula: all },
            ],
        })
        const lines = async (query: Query) => {
            const rows = await run(spec, scopedMeals, query, {}, on)
            return ['both', 'all'].map(
                id => rows.find(row => row.id === `c:${id}`)?.cells.grams || 0
            )
        }
        expect(await lines({ farm: 'f1' })).toEqual([301, 90_001])
        expect(await lines({ farm: 'f2' })).toEqual([20, 400])
        expect(await lines({})).toEqual([0, 0])
        await expect(lines({ farm: 'f9' })).rejects.toThrow()
    })

    test('the child rows, and the record that a child links to', async () => {
        const child = (...rest: object[]) => ({ path: [{ link: 'meals', mode: 'nest' }, ...rest] })
        const spec = {
            source: 'zoo.pens',
            noTotal: true,
            columns: [
                { id: 'name', ...field('name') },
                { id: 'day', ...child({ field: 'day' }) },
                { id: 'pen', ...child({ link: 'pen' }) },
            ],
            sort: [{ col: 'name' }],
        }
        const children = async (entries: ReportSource[], query: Query) =>
            (await run(spec, entries, query, {}, on))
                .filter(({ parent }) => parent)
                .map(({ cells }) => [cells.day, cells['pen@label']])
        expect(await children(scopedMeals, { farm: 'f1' })).toEqual([
            ['2026-03-01', 'North'],
            ['2026-03-03', 'South'],
        ])
        expect(await children(scopedMeals, { farm: 'f2' })).toEqual([['2026-03-02', 'South']])
        expect(await children(scopedMeals, {})).toEqual([])
        expect(await children(scoped, {})).toEqual([])
    })

    test('the figures that open another report', async () => {
        const drill = { report: TARGET, levels: { g: { day: { groupKey: 'g' } } } }
        const spec = ofMeals({
            columns: [day, { ...sum, drill }, square],
            groups: [{ id: 'g', col: 'day' }],
        })
        const opened = async (query: Query) =>
            valuesOf(await run(spec, scopedMeals, query, {}, on), 'grams@drill')
        expect(await opened({ farm: 'f1' })).toEqual([{ day: '2026-03-01' }, { day: '2026-03-03' }])
        expect(await opened({})).toEqual([])
    })

    test('the lookups that share one read', async () => {
        const until = (last: string) => ({
            op: 'lookup',
            source: 'zoo.meals',
            value: square.formula,
            pick: 'sum',
            where: { op: 'lte', args: [field('day'), { value: last }] },
        })
        const spec = {
            source: 'zoo.pens',
            noTotal: true,
            columns: [
                { id: 'name', ...field('name') },
                { id: 'early', formula: until('2026-03-01') },
                { id: 'late', formula: until('2026-03-31') },
            ],
            filter: { op: 'eq', args: [field('name'), { value: 'North' }] },
        }
        const found = async (query: Query) => {
            const [row] = await run(spec, scopedMeals, query, {}, on)
            return [row?.cells.early || 0, row?.cells.late || 0]
        }
        expect(await found({ farm: 'f1' })).toEqual([1, 90_001])
        expect(await found({ farm: 'f2' })).toEqual([0, 400])
        expect(await found({})).toEqual([0, 0])
        await expect(found({ farm: 'f9' })).rejects.toThrow()
    })
})

test('a source with no scope reads no query', async () => {
    const spec = ofMeals({ columns: [sum], sort: [{ col: 'grams' }] })
    expect(valuesOf(await run(spec, NO_SCOPE, {}), 'grams')).toEqual([1, 20, 300, 4000])
})
