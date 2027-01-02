import { DatabaseSync } from 'node:sqlite'
import { ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import { openPath } from '@tinycld/core/server/internal/reports/engine/run/result'
import {
    type RunInput,
    type RunOptions,
    runReport,
} from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { Priors } from '@tinycld/core/server/internal/reports/engine/sql/priors'
import { randomOf } from '@tinycld/core/server/internal/reports/engine/testing/farm'
import {
    nodeRead,
    plainStatement,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import {
    observed,
    planFaults,
    queryPlan,
    tableSteps,
} from '@tinycld/core/server/internal/reports/engine/testing/shape'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { beforeAll, describe, expect, test } from 'vitest'

// What the recorded runs of `corpus.test.ts` do not show: the form of the statements, the hidden rows, and the failures.

const SCHEMA = `
    CREATE TABLE zoo_pens (id TEXT PRIMARY KEY, name TEXT, size INTEGER) STRICT;
    CREATE TABLE zoo_meals (id TEXT PRIMARY KEY, pen TEXT, day TEXT, at INTEGER, grams INTEGER, note TEXT) STRICT;
    CREATE INDEX meals_pen_day ON zoo_meals (pen, day);
    INSERT INTO zoo_pens VALUES ('p1', 'North', 1), ('p2', 'South', 2), ('p3', '', 3);
    INSERT INTO zoo_meals VALUES ('m1', 'p1', '2026-03-01', 0, 10, 'a'), ('m2', 'p2', '2026-03-02', 0, 20, 'b'),
        ('m3', NULL, '2026-03-03', 0, 30, 'c'), ('m4', 'p3', '2026-03-04', 0, 40, 'd');
`

const meals: ReportSource = {
    key: 'zoo.meals',
    label: 'Meals',
    reads: { collection: 'zoo/meals' },
    fields: [
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'day', label: 'Day', type: 'date', textDay: true },
        { key: 'at', label: 'At', type: 'datetime' },
        {
            key: 'grams',
            label: 'Grams',
            type: 'number',
            aggregates: ['sum', 'avg', 'min', 'max', 'count', 'countDistinct'],
        },
    ],
    links: [
        {
            key: 'pen',
            label: 'Pen',
            target: 'zoo.pens',
            cardinality: 'toOne',
            field: 'pen',
        },
    ],
}
const pens: ReportSource = {
    key: 'zoo.pens',
    label: 'Pens',
    reads: { collection: 'zoo/pens' },
    fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'size', label: 'Size', type: 'number' },
    ],
    links: [
        {
            key: 'meals',
            label: 'Meals',
            target: 'zoo.meals',
            cardinality: 'toMany',
            backField: 'pen',
        },
    ],
}

const field = (name: string) => ({ path: [{ field: name }] })
const ofPen = (name: string) => ({ path: [{ link: 'pen' }, { field: name }] })
const note = { id: 'note', ...field('note') }
const grams = { id: 'grams', ...field('grams'), aggregate: 'sum' }

interface Setup {
    db?: DatabaseSync
    visible?: Visible
    options?: RunOptions
    input?: Partial<RunInput>
    entries?: ReportSource[]
}

function setUp(spec: Record<string, unknown>, setup: Setup = {}) {
    const { visible, options = {}, input, entries = [meals, pens] } = setup
    const db = setup.db ?? makeDatabase()
    const sources = buildSources(entries, null)
    const loaded = loadSpec({ version: 4, source: 'zoo.meals', ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const { read: reading, seen } = observed(nodeRead(db, visible))
    const run = () =>
        runReport({
            spec: loaded.spec,
            params: {},
            options: { today: '2026-03-15', ...options },
            reader: { query: {} } as ReportReader,
            reading,
            sources,
            ...input,
        })
    return { db, seen, run }
}

function makeDatabase(): DatabaseSync {
    const db = new DatabaseSync(':memory:')
    db.exec(SCHEMA)
    return db
}

const cellsOf = async (spec: Record<string, unknown>, setup?: Setup) => {
    const { rows } = await setUp(spec, setup).run()
    return rows.filter(row => row.kind === 'detail').map(row => row.cells)
}
const refusalOf = async (run: Promise<unknown>) => {
    const error = await run.then(
        () => undefined,
        thrown => thrown
    )
    return error instanceof RunRefused ? error.refusal : error
}

describe('the rows of the reader', () => {
    test('a hidden row is in no cell and in no total', async () => {
        const { rows } = await setUp(
            { columns: [note, grams] },
            { visible: { 'zoo/meals': ['m1', 'm4'] } }
        ).run()
        expect(rows.map(({ id }) => id)).toEqual(['d:m1', 'd:m4', 'total'])
        expect(rows.at(-1)?.cells).toEqual({ note: null, grams: 50 })
    })

    test('a hidden linked record gives empty cells and the row stays', async () => {
        const pen = { id: 'pen', path: [{ link: 'pen' }] }
        const columns = [note, pen, { id: 'size', ...ofPen('size') }]
        const cells = await cellsOf({ columns }, { visible: { 'zoo/pens': ['p1', 'p3'] } })
        expect(cells).toEqual([
            { note: 'a', pen: 'p1', 'pen@label': 'North', size: 1 },
            { note: 'b', pen: null, 'pen@label': null, size: null },
            { note: 'c', pen: null, 'pen@label': null, size: null },
            { note: 'd', pen: 'p3', 'pen@label': '(no name)', size: 3 },
        ])
    })

    test('a required link leaves out a row whose record is not there or is hidden', async () => {
        const pen = { id: 'pen', path: [{ link: 'pen', with: 'required' }, { field: 'name' }] }
        const { rows } = await setUp(
            { columns: [note, pen, grams] },
            { visible: { 'zoo/pens': ['p1', 'p3'] } }
        ).run()
        expect(rows.map(({ id }) => id)).toEqual(['d:m1', 'd:m4', 'total'])
        expect(rows.at(-1)?.cells.grams).toBe(50)
    })

    test('a total over linked rows counts only the visible ones', async () => {
        const columns = [
            { id: 'name', ...field('name') },
            {
                id: 'grams',
                path: [{ link: 'meals', mode: 'aggregate' }, { field: 'grams' }],
                aggregate: 'sum',
            },
        ]
        const cells = await cellsOf(
            { source: 'zoo.pens', columns },
            { visible: { 'zoo/meals': ['m2'] } }
        )
        expect(cells.map(cell => cell.grams)).toEqual([0, 20, 0])
    })
})

describe('the statements', () => {
    // Formulas in each place that a report with no groups has
    const spec = {
        columns: [
            note,
            grams,
            { id: 'twice', formula: { op: 'mul', args: [field('grams'), { value: 2 }] } },
        ],
        noTotal: true,
        filter: {
            op: 'and',
            args: [
                { op: 'eq', args: [ofPen('id'), { value: 'p1' }] },
                {
                    op: 'between',
                    args: [field('day'), { value: '2026-03-01' }, { value: '2026-03-31' }],
                },
                {
                    op: 'gt',
                    args: [{ op: 'mul', args: [field('grams'), field('grams')] }, { value: 0 }],
                },
            ],
        },
        sort: [{ formula: { op: 'sub', args: [{ value: 0 }, field('grams')] } }],
    }

    test('have both barriers around each read of a table', async () => {
        const { db, seen, run } = setUp(spec)
        await run()
        expect(seen.length).toBeGreaterThan(0)
        for (const statement of seen) {
            const { text } = plainStatement(statement)
            const [, ...sources] = text.split(/(?=AS\s+MATERIALIZED)/)
            for (const source of sources) expect(source).toMatch(/LIMIT -1\s*\)/)
            // No table is read outside a source
            const last = sources.at(-1)?.replace(/^.*LIMIT -1\s*\)/s, '')
            expect(last).not.toMatch(/zoo_/)
            expect(queryPlan(db, statement)).toContainEqual(expect.stringMatching(/^MATERIALIZE/))
        }
    })

    test('a formula of the filter is not in the rows behind the barrier', async () => {
        const { seen, run } = setUp(spec)
        await run()
        for (const statement of seen) {
            const [rows = ''] = plainStatement(statement).text.split('LIMIT -1')
            expect(rows).toContain('zoo_meals')
            expect(rows).not.toMatch(/\*|abs/)
        }
    })

    describe.each(['no statistics', 'statistics'])('with %s', statistics => {
        const db = makeDatabase()
        beforeAll(() => {
            const pen = db.prepare('INSERT INTO zoo_pens VALUES (?, ?, 1)')
            const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, 0, 1, ?)')
            db.exec('BEGIN')
            for (let i = 0; i < 100; i += 1) pen.run(`pen${i}`, `Pen ${i}`)
            for (let i = 0; i < 5000; i += 1) {
                const day = `2026-0${1 + (i % 9)}-15`
                meal.run(`meal${i}`, `pen${i % 100}`, day, `Meal ${i}`)
            }
            db.exec('COMMIT')
            if (statistics === 'statistics') db.exec('ANALYZE')
        })

        test('a filter on a link and a day finds the rows by the index', async () => {
            const { seen, run } = setUp(spec, { db })
            await run()
            for (const statement of seen) {
                const plan = queryPlan(db, statement)
                expect(plan).toContainEqual(
                    expect.stringContaining('meals_pen_day (pen=? AND day>? AND day<?)')
                )
                expect(planFaults(plan, ['zoo_meals', 'zoo_pens'])).toEqual([])
            }
        })
    })

    test('a column that others read two times is computed one time', async () => {
        // Each column adds the one before it to itself, so without steps the text doubles with each column
        const columns = Array.from({ length: 8 }, (_, i) => ({
            id: `c${i}`,
            ...(i === 0
                ? field('grams')
                : { formula: { op: 'add', args: [{ col: `c${i - 1}` }, { col: `c${i - 1}` }] } }),
        }))
        const { seen, run } = setUp({ columns, noTotal: true })
        const { rows } = await run()
        expect(rows.map(row => row.cells.c7)).toEqual([1280, 2560, 3840, 5120])
        for (const statement of seen) {
            const reads = plainStatement(statement).text.match(/typeof/g) ?? []
            expect(reads.length).toBeLessThan(8 * 10)
        }
    })
})

describe('a lookup', () => {
    const call = (op: string, ...args: object[]) => ({ op, args })
    const samePen = call('eq', { path: [{ link: 'pen' }] }, { outer: [{ link: 'pen' }] })
    const isAbove = (grams: number) =>
        call('gt', call('mul', field('grams'), field('grams')), { value: grams })
    const lookUp = (where: object, rest = {}) => ({
        op: 'lookup',
        source: 'zoo.meals',
        value: field('grams'),
        pick: 'sum',
        where,
        ...rest,
    })
    const manyRows = (statistics: boolean) => {
        const db = makeDatabase()
        const pen = db.prepare('INSERT INTO zoo_pens VALUES (?, ?, 1)')
        const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, 0, 1, ?)')
        db.exec('BEGIN')
        for (let i = 0; i < 1000; i += 1) pen.run(`pen${i}`, `Pen ${i}`)
        for (let i = 0; i < 5000; i += 1)
            meal.run(`meal${i}`, `pen${i % 1000}`, `2026-0${1 + (i % 9)}-15`, `Meal ${i}`)
        db.exec('COMMIT')
        if (statistics) db.exec('ANALYZE')
        return db
    }
    const twice = {
        columns: [
            note,
            { id: 'all', formula: lookUp(samePen) },
            { id: 'again', formula: call('add', lookUp(samePen), { value: 1 }) },
        ],
        noTotal: true,
        sort: [{ col: 'note' }],
    }

    test('has both barriers around its rows, and its formulas are outside of them', async () => {
        const { db, seen, run } = setUp({
            columns: [note, { id: 'all', formula: lookUp(call('and', samePen, isAbove(1))) }],
            noTotal: true,
        })
        await run()
        const sources = seen.flatMap(statement =>
            plainStatement(statement)
                .text.split(/(?=AS\s+MATERIALIZED)/)
                .filter(source => /zoo_meals/.test(source))
        )
        // The ids of the page, the rows of the page and those of the lookup
        expect(sources).toHaveLength(3)
        for (const source of sources) {
            expect(source).toMatch(/LIMIT -1\s*\)/)
            expect(source.split('LIMIT -1')[0]).not.toMatch(/\*|abs/)
            expect(source.split('LIMIT -1').at(-1)).not.toMatch(/zoo_/)
        }
        for (const statement of seen)
            expect(queryPlan(db, statement)).toContainEqual(expect.stringMatching(/^MATERIALIZE/))
    })

    test.each([
        ['no statistics', false],
        ['statistics', true],
    ])('of a page of 200 rows is in its statement and reads by the index, with %s', async (_, has) => {
        const { db, seen, run } = setUp(twice, { db: manyRows(has), options: { limit: 200 } })
        const { rows } = await run()
        expect(rows).toHaveLength(200)
        // Each pen has five meals of one gram
        expect(rows[0]?.cells).toEqual({ note: 'Meal 0', all: 5, again: 6 })
        // The ids of the page, then its cells
        expect(seen).toHaveLength(2)
        const steps = seen.flatMap(statement => tableSteps(db, statement, 'zoo_meals'))
        const searches = steps.filter(step => /^SEARCH \S+ USING INDEX meals_pen_day/.test(step))
        // Two equal lookups are one read, beside the reads of the ids and of the rows of the page
        expect(searches).toHaveLength(1)
        expect(steps).toHaveLength(3)
    })

    test('32 lookups, and the longest chain of formulas with a lookup each, run', async () => {
        const columnsOf = (length: number, formula: (i: number, value: object) => object) =>
            Array.from({ length }, (_, i) => ({
                id: `c${i}`,
                formula: formula(i, lookUp(call('and', samePen, isAbove(i)))),
            }))
        const alone = await cellsOf({ columns: columnsOf(32, (_, value) => value), noTotal: true })
        expect(alone.map(cells => cells.c31)).toEqual([10, 20, 30, 40])
        const chain = await cellsOf({
            // The checker counts the levels of the lookup too, so the chain is shorter than 32
            columns: columnsOf(28, (i, value) =>
                i === 0 ? value : call('add', { col: `c${i - 1}` }, value)
            ),
            noTotal: true,
        })
        expect(chain.map(cells => cells.c27)).toEqual([280, 560, 840, 1120])
    })

    test('counts no hidden row', async () => {
        const where = call('gt', field('grams'), { value: 0 })
        const count = { id: 'n', formula: lookUp(where, { pick: 'count' }) }
        const spec = { columns: [note, count], noTotal: true }
        expect(await cellsOf(spec, { visible: { 'zoo/meals': ['m1', 'm4'] } })).toEqual([
            { note: 'a', n: 2 },
            { note: 'd', n: 2 },
        ])
    })
})

describe('a condition on the fiscal year of a day', () => {
    const year = (day: object) => ({ op: 'fiscalYear', args: [day] })
    const days = ['2025-02-28', '2025-03-01', '2026-02-28', '2026-03-01', '2026-12-31']
    const db = makeDatabase()
    db.exec('DELETE FROM zoo_meals')
    const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, 0, 1, ?)')
    for (const [i, day] of days.entries()) meal.run(`f${i}`, 'p1', day, day)

    test.each([
        ['lt', 3, [0]],
        ['lte', 3, [0, 1, 2]],
        ['gt', 3, [3, 4]],
        ['gte', 3, [1, 2, 3, 4]],
        ['lt', 1, []],
        ['lte', 1, [0, 1]],
        ['gt', 1, [2, 3, 4]],
        ['gte', 1, [0, 1, 2, 3, 4]],
    ])('%s bounds the days, and the year starts in month %i', async (op, month, found) => {
        const known = year({ value: '2025-08-15' })
        const filterOf = (...args: object[]) => ({ op, args })
        const setup = {
            db,
            entries: [{ ...meals, fiscalStartMonth: async () => month }, pens],
        }
        const { seen, run } = setUp(
            { columns: [note], noTotal: true, filter: filterOf(year(field('day')), known) },
            setup
        )
        const { rows } = await run()
        expect(rows.map(row => row.cells.note)).toEqual(found.map(i => days[i]))
        const [first] = seen
        const [source] = first ? plainStatement(first).text.split('LIMIT -1') : []
        expect(source).toMatch(/WHERE .*"day"/s)
    })
})

// A comparison of a stored day with a known day finds its rows by a bound. The bound must keep each row that the
// comparison keeps: one day too tight gives a wrong balance with no error
describe('a condition on the first day of a known month', () => {
    const call = (op: string, ...args: object[]) => ({ op, args })
    const params = [{ id: 'p', label: 'P', type: 'date' }]
    const first = call('startOfMonth', { param: 'p' })
    const yearEarlier = call('startOfMonth', call('addMonths', { param: 'p' }, { value: -12 }))

    interface Run {
        p?: string
        zone?: number
        month?: number
    }

    async function run(db: DatabaseSync, spec: object, { p, zone = 0, month = 1 }: Run) {
        const { seen, run } = setUp(
            { params, noTotal: true, ...spec },
            {
                db,
                entries: [{ ...meals, fiscalStartMonth: async () => month }, pens],
                options: { zone: { name: 'Test', changes: [[0, zone]] }, limit: 10_000 },
                input: { params: p === undefined ? {} : { p } },
            }
        )
        const { rows } = await run()
        // With `Priors`, the text has the filters of each table, which are the bounds
        const statements = seen.map(statement => plainStatement(statement, {}, new Priors()))
        return { rows: rows.filter(row => row.kind === 'detail'), statements }
    }

    const lookup = {
        op: 'lookup',
        source: 'zoo.meals',
        value: field('grams'),
        pick: 'sum',
        where: call(
            'and',
            call('eq', { path: [{ link: 'pen' }] }, { outer: [{ link: 'pen' }] }),
            call('gte', field('day'), first)
        ),
    }
    const dayOnly = { columns: [note], filter: call('gte', field('day'), first) }
    const instant = { columns: [note], filter: call('gte', field('at'), first) }
    const ofLookup = { columns: [note, { id: 'sum', formula: lookup }] }
    const firstInstant = (day: string, minutes: number) =>
        Date.parse(`${day}T00:00:00Z`) - minutes * 60_000

    test.each([
        ['a text day', dayOnly, { p: '2026-03-17' }, 'day', '2026-03-01'],
        ['the first of a month', dayOnly, { p: '2026-03-01' }, 'day', '2026-03-01'],
        ['a lookup', ofLookup, { p: '2026-03-17' }, 'day', '2026-03-01'],
        [
            'an instant, west of UTC',
            instant,
            { p: '2026-03-31', zone: -300 },
            'at',
            firstInstant('2026-03-01', -300),
        ],
        [
            'an instant, east of UTC',
            instant,
            { p: '2026-03-31', zone: 120 },
            'at',
            firstInstant('2026-03-01', 120),
        ],
    ])('%s bounds the rows', async (_, spec, values, column, bound) => {
        const { statements } = await run(makeDatabase(), spec, values)
        const bounded = statements.filter(({ text }) => text.includes(`"${column}" >= ?`))
        expect(bounded.length).toBeGreaterThan(0)
        expect(bounded.flatMap(statement => statement.values)).toContain(bound)
    })

    const yearLater = call('startOfMonth', call('addMonths', { param: 'p' }, { value: 12 }))

    test.each([
        ['an empty param', dayOnly, {}],
        [
            'a day past the last year',
            { columns: [note], filter: call('gte', field('day'), yearLater) },
            { p: '9999-06-15' },
        ],
    ])('%s bounds nothing', async (_, spec, values) => {
        const { statements } = await run(makeDatabase(), spec, values)
        expect(statements.length).toBeGreaterThan(0)
        for (const { text } of statements) expect(text).not.toContain('"day" >=')
    })

    // The negation of the opposite comparison gives the same rows, and gives no bound. Its day is computed here, so the
    // day of the engine is tested too
    const OPPOSITE = { gte: 'lt', gt: 'lte', lt: 'gte', lte: 'gt' } as const

    test('gives the rows of the same condition with no bound, on random days', async () => {
        const { below, pick } = randomOf(7)
        const db = makeDatabase()
        db.exec('DELETE FROM zoo_meals')
        const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, ?, ?, ?)')
        /** Mostly the days at the two ends of a month, where a bound can be one day wrong. */
        const randomDay = () => {
            const [year, month] = [2023 + below(4), below(12)]
            const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
            const date = pick([1, 2, 1 + below(last), last - 1, last])
            return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10)
        }
        for (let i = 0; i < 600; i += 1) {
            const day = randomDay()
            const at = Date.parse(`${randomDay()}T00:00:00Z`) + (below(29) - 14) * 3_600_000
            meal.run(`r${i}`, `p${1 + below(3)}`, day, at, 1 + below(100), `r${i}`)
        }

        for (let round = 0; round < 300; round += 1) {
            const values = {
                p: randomDay(),
                zone: pick([-600, -300, 0, 120, 840]),
                month: pick([1, 4, 7, 10]),
            }
            const column = field(pick(['day', 'at']))
            const back = pick([0, 1])
            const from = back ? yearEarlier : first
            const known = {
                value: `${Number(values.p.slice(0, 4)) - back}${values.p.slice(4, 8)}01`,
            }
            const op = pick(['gte', 'gt', 'lt', 'lte', 'eq', 'between', 'year'])
            const not = (name: keyof typeof OPPOSITE, day: object) =>
                call('not', call(OPPOSITE[name], column, day))
            const sameYear = (day: object) =>
                call('eq', call('fiscalYear', column), call('fiscalYear', day))
            const pairs = {
                gte: [call('gte', column, from), not('gte', known)],
                gt: [call('gt', column, from), not('gt', known)],
                lt: [call('lt', column, from), not('lt', known)],
                lte: [call('lte', column, from), not('lte', known)],
                eq: [call('eq', column, from), call('not', call('ne', column, known))],
                between: [
                    call('between', column, from, { param: 'p' }),
                    call('and', not('gte', known), not('lte', { param: 'p' })),
                ],
                year: [
                    call('and', call('gte', column, from), sameYear(from)),
                    call('and', not('gte', known), call('not', call('not', sameYear(known)))),
                ],
            }
            const [bounded, unbounded] = pairs[op]
            const notes = async (filter: object | undefined) => {
                const { rows } = await run(db, { columns: [note], filter }, values)
                return rows.map(row => row.cells.note)
            }
            const about = JSON.stringify({ ...values, column, op })
            expect(await notes(bounded), about).toEqual(await notes(unbounded))
        }
    })
})

describe('a param with no value', () => {
    const params = [{ id: 'p', label: 'P', type: 'text' }]
    const param = { param: 'p' }
    const spec = (rest: Record<string, unknown>) => ({ params, noTotal: true, ...rest })
    const op = (name: string, ...args: unknown[]) => ({ op: name, args })
    const db = makeDatabase()
    db.exec("UPDATE zoo_meals SET note = NULL WHERE id = 'm3'")

    test.each([
        ['isEmpty', op('isEmpty', param), true],
        ['not isEmpty', op('not', op('isEmpty', param)), false],
        ['ne', op('ne', param, { value: 'x' }), true],
        ['eq', op('eq', param, { value: 'x' }), false],
    ])('is a blank value in showWhen: %s', async (_, showWhen, isShown) => {
        const { columns } = await setUp(spec({ columns: [note, { ...grams, showWhen }] })).run()
        expect(columns.map(({ id }) => id)).toEqual(isShown ? ['note', 'grams'] : ['note'])
    })

    test('alone as showWhen, the param keeps the column', async () => {
        const columns = [note, { ...grams, showWhen: { param: 'r' } }]
        const ranges = [{ id: 'r', label: 'R', type: 'dateRange' }]
        const result = await setUp({ params: ranges, columns }).run()
        expect(result.columns.map(({ id }) => id)).toEqual(['note', 'grams'])
    })

    test('is a blank value in a column and in a tone', async () => {
        const same = op('eq', field('note'), param)
        const columns = [
            { id: 'same', formula: same },
            { id: 'grams', ...field('grams'), tone: { when: same, tone: 'warning' } },
        ]
        expect(await cellsOf(spec({ columns }), { db })).toEqual([
            { same: false, grams: 10 },
            { same: false, grams: 20 },
            { same: true, grams: 30, 'grams@tone': 'warning' },
            { same: false, grams: 40 },
        ])
    })

    test.each([
        ['a condition', op('eq', field('note'), param), ['a', 'b', null, 'd']],
        ['not a condition', op('not', op('eq', field('note'), param)), ['a', 'b', null, 'd']],
        [
            'a condition on linked records',
            { op: 'exists', link: [{ link: 'pen' }], where: op('eq', field('name'), param) },
            ['a', 'b', null, 'd'],
        ],
        // Here the param has an answer: it is empty
        ['isEmpty', op('isEmpty', param), ['a', 'b', null, 'd']],
        ['not isEmpty', op('not', op('isEmpty', param)), []],
        // The column has the value that its cell shows
        ['a column', { col: 'same' }, [null]],
    ])('in the filter: %s', async (_, filter, notes) => {
        const columns = [note, { id: 'same', formula: op('eq', field('note'), param) }]
        const cells = await cellsOf(spec({ columns, filter }), { db })
        expect(cells.map(cell => cell.note)).toEqual(notes)
    })

    test('a date range in a column holds no day', async () => {
        const columns = [{ id: 'in', formula: op('between', field('day'), { param: 'r' }) }]
        const ranges = [{ id: 'r', label: 'R', type: 'dateRange' }]
        const cells = await cellsOf({ params: ranges, noTotal: true, columns })
        expect(cells.map(cell => cell.in)).toEqual([null, null, null, null])
    })
})

// With the text of its value two times, a statement of 15 of them has 32,768 times the text of one
describe('between in itself, 15 times', () => {
    const between = (...args: object[]) => ({ op: 'between', args })
    const makes = (test: (inner: object) => object, yes: object, no: object, start: object) =>
        Array.from({ length: 15 }, () => test).reduce<object>(
            (inner, wrap) => ({ op: 'if', args: [wrap(inner), yes, no] }),
            start
        )
    const [first, other] = [{ value: '2026-03-02' }, { value: '2026-05-01' }]
    const morning = Date.UTC(2026, 2, 2, 9)
    const db = makeDatabase()
    db.exec(`UPDATE zoo_meals SET at = ${morning} WHERE id <> 'm1'`)
    const params = [{ id: 'r', label: 'R', type: 'dateRange' }]
    const input = { params: { r: { from: '2026-03-02', to: '2026-03-03' } } }

    // Each level turns the answer: a day in the range gives one outside of it, and that gives one in it
    test('days in a range of days', async () => {
        const formula = makes(x => between(x, { param: 'r' }), other, first, field('day'))
        const cells = await cellsOf(
            { params, columns: [note, { id: 'c', formula }], noTotal: true },
            { db, input }
        )
        expect(cells.map(({ c }) => c)).toEqual([
            '2026-03-02',
            '2026-05-01',
            '2026-05-01',
            '2026-03-02',
        ])
    })

    test.each([
        ['two days', [first, first]],
        ['a range of days', [{ param: 'r' }]],
        ['two instants', [field('at'), field('at')]],
    ])('instants in %s', async (_, limits) => {
        const inner = (x: object) => between(x, ...limits)
        const formula = {
            op: 'if',
            args: [
                inner(makes(inner, field('at'), field('at'), field('at'))),
                { value: 1 },
                { value: 0 },
            ],
        }
        const cells = await cellsOf(
            { params, columns: [note, { id: 'c', formula }], noTotal: true },
            { db, input }
        )
        const isAll = limits[0] !== first && !('param' in (limits[0] ?? {}))
        expect(cells.map(({ c }) => c)).toEqual([isAll ? 1 : 0, 1, 1, 1])
    })
})

describe('the last day that a field can hold', () => {
    const last = '9999-12-31'
    const day = field('day')
    const db = makeDatabase()
    db.exec(`UPDATE zoo_meals SET day = '${last}' WHERE id = 'm4'`)

    test.each([
        ['between', { op: 'between', args: [day, { value: '2026-03-02' }, { value: last }] }, 3],
        ['a date range', { op: 'between', args: [day, { param: 'r' }] }, 3],
        ['lte', { op: 'lte', args: [day, { value: last }] }, 4],
        ['lt', { op: 'lt', args: [day, { value: last }] }, 3],
        ['eq', { op: 'eq', args: [day, { value: last }] }, 1],
    ])('%s finds its rows', async (_, filter, count) => {
        const params = [{ id: 'r', label: 'R', type: 'dateRange' }]
        const input = { params: { r: { from: '2026-03-02', to: last } } }
        const cells = await cellsOf(
            { params, columns: [note], filter, noTotal: true },
            { db, input }
        )
        expect(cells).toHaveLength(count)
    })
})

describe('the pages', () => {
    test('rows with one sort value are each on one page', async () => {
        const spec = { columns: [note], sort: [{ col: 'note' }], noTotal: true }
        const db = makeDatabase()
        db.exec("UPDATE zoo_meals SET note = 'same'")
        const ids: string[] = []
        let cursor: string | undefined
        do {
            const { rows, page } = await setUp(spec, { db, options: { limit: 1, cursor } }).run()
            ids.push(...rows.map(row => row.id))
            cursor = page?.next
        } while (cursor)
        expect(ids).toEqual(['d:m1', 'd:m2', 'd:m3', 'd:m4'])
    })

    test('a cursor of another order is refused', async () => {
        const first = await setUp({ columns: [note] }, { options: { limit: 1 } }).run()
        const options = { cursor: first.page?.next, sort: [{ col: 'note' }] }
        const refusal = await refusalOf(setUp({ columns: [note] }, { options }).run())
        expect(refusal).toEqual({
            status: 400,
            problems: {
                'options.cursor': {
                    code: 'invalid',
                    message: 'the cursor is not one this report gave',
                },
            },
        })
    })
})

describe('the parts of a result', () => {
    test('an old name of a field gives a notice', async () => {
        const { notices } = await setUp(
            { columns: [note, { id: 'mass', ...field('mass') }] },
            { entries: [{ ...meals, aliases: { mass: 'grams' } }, pens] }
        ).run()
        expect(notices).toEqual([
            expect.objectContaining({
                code: 'aliased',
                aliases: [expect.objectContaining({ from: 'mass', to: 'grams' })],
            }),
        ])
    })

    test('a record with no text field shows its first field', async () => {
        const [name, size] = pens.fields
        if (!name || !size) throw new Error('the source has two fields')
        const { rows } = await setUp(
            { columns: [{ id: 'pen', path: [{ link: 'pen' }] }] },
            { entries: [meals, { ...pens, fields: [size] }] }
        ).run()
        expect(rows[0]).toMatchObject({ label: '1', labelType: 'number', labelValue: 1 })
    })

    test('a row opens only a page of its package', () => {
        expect(openPath('zoo', 'zoo/meals/m1')).toBe('zoo/meals/m1')
        for (const path of [
            'zoo',
            'zoo/',
            'farm/m1',
            'zoo//m1',
            'zoo/m1/',
            'zoo/../x',
            'zoo/a?b',
            '',
        ])
            expect(openPath('zoo', path)).toBeUndefined()
    })

    test('a reader whom the source does not admit gets no row', async () => {
        const admit = async () => {
            throw new Error('not you')
        }
        const { run, seen } = setUp({ columns: [note] }, { entries: [{ ...meals, admit }, pens] })
        await expect(run()).rejects.toThrow('not you')
        expect(seen).toEqual([])
    })
})

test('a source that gives only its currency also has its watched collections in the topics', async () => {
    const entries: ReportSource[] = [
        meals,
        {
            ...pens,
            fields: [{ key: 'size', label: 'Size', type: 'money' }],
            currency: async () => 'EUR',
            watch: ['zoo/settings'],
        },
    ]
    const spec = {
        columns: [note, { id: 'size', ...ofPen('size') }],
        groups: [{ id: 'g', col: 'note' }],
    }
    const closed = await setUp(spec, { entries }).run()
    expect(closed.columns[1]).toMatchObject({ currency: 'EUR' })
    expect(closed.topics).toEqual(['zoo/meals', 'zoo/settings'])
    const open = await setUp(spec, { entries, options: { expandAll: true } }).run()
    expect(open.topics).toEqual(['zoo/meals', 'zoo/pens', 'zoo/settings'])
    const quiet = entries.with(1, { ...entries[1], notLive: true })
    const byHand = await setUp(spec, { entries: quiet }).run()
    expect(byHand).toMatchObject({ topics: [], manual: true })
})

describe('the largest number that a cell shows', () => {
    const largest = 9007199254740991
    const db = makeDatabase()
    db.exec(`UPDATE zoo_meals SET grams = ${largest} WHERE id = 'm1'`)
    const add = (...args: object[]) => ({
        id: 'c',
        formula: { op: 'add', args: [field('grams'), ...args] },
    })
    const cellOf = async (column: object) =>
        (await cellsOf({ columns: [note, column], noTotal: true }, { db }))[0]?.c

    test('is 2^53 - 1, and a step can be larger', async () => {
        expect(await cellOf(add({ value: 0 }))).toBe(largest)
        expect(await cellOf(add({ value: 10 }, { value: -10 }))).toBe(largest)
        expect(await refusalOf(cellOf(add({ value: 1 })))).toMatchObject({ status: 422 })
    })

    test('is not the limit of a result with decimals', async () => {
        expect(await cellOf(add({ value: 1e16 }, { value: 0.5 }))).toBe(19007199254740990)
    })
})

describe('a failure', () => {
    const square = { id: 'square', formula: { op: 'mul', args: [field('grams'), field('grams')] } }

    test('of an amount that is too large refuses the run', async () => {
        const db = makeDatabase()
        db.exec("UPDATE zoo_meals SET grams = 9007199254740991 WHERE id = 'm1'")
        const refusal = await refusalOf(
            setUp({ columns: [note, square], noTotal: true }, { db }).run()
        )
        expect(refusal).toEqual({
            status: 422,
            problems: {
                spec: {
                    code: 'amount_too_large',
                    message: 'An amount in the report is too large to total.',
                },
            },
        })
    })

    test.each([
        ['a statement that takes too long', new ReadFailure('too_slow', new Error('slow'))],
        // Code of a package can throw any value
        ['a thrown null', null],
    ])('of %s gives no rows', async (_, failure) => {
        const reading = {
            ...nodeRead(makeDatabase()),
            all: () => Promise.reject(failure),
        }
        const thrown = await setUp({ columns: [note] }, { input: { reading } })
            .run()
            .then(
                () => 'rows',
                error => error
            )
        expect(thrown).toBe(failure)
    })
})
