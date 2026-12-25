import { DatabaseSync } from 'node:sqlite'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import type {
    ReportReader,
    ReportSource,
    SourceCondition,
} from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ResultRow } from '@tinycld/core/shared/internal/reports/types'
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
    const sources = buildSources(entries, null)
    expect(sources.problems).toEqual({})
    const loaded = loadSpec({ version: 4, ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const { rows } = await runReport({
        spec: loaded.spec,
        params,
        options: { today: '2026-03-15' },
        reader: { query } as ReportReader,
        reading: nodeRead(on),
        sources,
    })
    return rows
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

test('a source with no scope reads no query', async () => {
    const spec = ofMeals({ columns: [sum], sort: [{ col: 'grams' }] })
    expect(valuesOf(await run(spec, NO_SCOPE, {}), 'grams')).toEqual([1, 20, 300, 4000])
})
