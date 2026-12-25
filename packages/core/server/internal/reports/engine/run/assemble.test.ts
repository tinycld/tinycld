import { DatabaseSync } from 'node:sqlite'
import type { ReadOptions } from '@tinycld/core/server/internal/reports/engine/read'
import { PastRows } from '@tinycld/core/server/internal/reports/engine/run/grouped'
import { decoded, encoded } from '@tinycld/core/server/internal/reports/engine/run/paging'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import {
    type RunInput,
    type RunOptions,
    runReport,
} from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { Statement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    nodeRead,
    plainStatement,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed, queryPlan } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { feedings, writeBulk } from '@tinycld/core/server/internal/reports/testing/bulk'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, test } from 'vitest'

// What the recorded runs of `corpus.test.ts` do not show of a report with groups: the pages of each size, the changes
// between two pages, and the form of the statements.

const SCHEMA = `
    CREATE TABLE zoo_animals (id TEXT PRIMARY KEY, name TEXT, species TEXT, weight INTEGER) STRICT;
    CREATE TABLE zoo_feedings (
        id TEXT PRIMARY KEY, animal TEXT, cost INTEGER, currency TEXT, grams INTEGER, fed INTEGER, note TEXT, due TEXT
    ) STRICT;
    CREATE TABLE zoo_treats (id TEXT PRIMARY KEY, label TEXT) STRICT;
    INSERT INTO zoo_animals VALUES ('leo', 'Leo', 'lion', 190), ('zed', 'Zed', 'zebra', 300),
        ('eli', 'Eli', 'lion', 90), ('odd', 'Odd', NULL, 5);
    INSERT INTO zoo_feedings VALUES
        ('f1', 'leo', 1000, 'USD', 500, 1767225600000, 'f1', '2026-01-01'),
        ('f2', 'leo', 2500, 'USD', 800, 1769904000000, 'f2', '2026-02-01'),
        ('f3', 'zed', 700, 'USD', 300, 1772323200000, 'f3', '2026-03-01'),
        ('f4', 'zed', 300, 'USD', 100, 1775001600000, 'f4', '2026-04-01');
`
const WITH_EUROS = `INSERT INTO zoo_feedings VALUES
    ('e1', 'leo', 90, 'EUR', 5, 1767225600000, 'e1', '2026-01-02'),
    ('e2', 'odd', 60, 'EUR', 6, 1767225600000, NULL, '2026-01-03')`

const amounts = ['sum', 'avg', 'min', 'max', 'count', 'countDistinct'] as const
const feedingSource: ReportSource = {
    key: 'zoo.feedings',
    label: 'Feedings',
    reads: { collection: 'zoo/feedings' },
    fields: [
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'currency', label: 'Currency', type: 'text' },
        {
            key: 'cost',
            label: 'Cost',
            type: 'money',
            currency: 'currency',
            aggregates: [...amounts],
        },
        { key: 'grams', label: 'Grams', type: 'number', aggregates: [...amounts] },
        { key: 'fed', label: 'Fed', type: 'date' },
    ],
    links: [
        {
            key: 'animal',
            label: 'Animal',
            target: 'zoo.animals',
            cardinality: 'toOne',
            field: 'animal',
        },
    ],
}
const animalSource: ReportSource = {
    key: 'zoo.animals',
    label: 'Animals',
    reads: { collection: 'zoo/animals' },
    fields: [
        { key: 'name', label: 'Name', type: 'text' },
        { key: 'species', label: 'Species', type: 'text' },
        { key: 'weight', label: 'Weight', type: 'number' },
    ],
    links: [],
}
const mealSource: ReportSource = {
    key: 'zoo.meals',
    label: 'Meals',
    reads: {
        parts: [
            { collection: 'zoo/feedings', columns: { note: 'note', grams: 'grams' } },
            { collection: 'zoo/treats', columns: { note: 'label' } },
        ],
    },
    fields: [
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'grams', label: 'Grams', type: 'number', aggregates: [...amounts] },
    ],
    links: [],
}

const field = (name: string) => ({ path: [{ field: name }] })
const call = (op: string, ...args: unknown[]) => ({ op, args })
const note = { id: 'note', ...field('note') }
const cost = { id: 'cost', ...field('cost'), aggregate: 'sum' }
const grams = { id: 'grams', ...field('grams'), aggregate: 'sum' }
const species = { id: 'species', path: [{ link: 'animal' }, { field: 'species' }] }
const animal = { id: 'animal', path: [{ link: 'animal' }] }
const byNote = {
    columns: [note, cost],
    groups: [{ id: 'g', col: 'note', subtotals: true }],
    sort: [{ col: 'note' }],
}
const bySpecies = {
    columns: [species, note, cost],
    groups: [{ id: 'g', col: 'species', open: true, subtotals: true, opening: { label: 'Start' } }],
    sort: [{ col: 'note' }],
}
const twoLevels = {
    columns: [species, animal, note, cost],
    groups: [
        { id: 's', col: 'species', open: true, subtotals: true },
        { id: 'a', col: 'animal', open: true, subtotals: true },
    ],
    sort: [{ col: 'note' }],
}

function makeDatabase(...changes: string[]) {
    const db = new DatabaseSync(':memory:')
    for (const text of [SCHEMA, ...changes]) db.exec(text)
    return db
}

interface Setup {
    db?: DatabaseSync
    visible?: Visible
    input?: Partial<RunInput>
}

function setUp(spec: Record<string, unknown>, setup: Setup = {}) {
    const { db = makeDatabase(), visible, input } = setup
    const sources = buildSources([feedingSource, animalSource, mealSource], null)
    const loaded = loadSpec({ version: 4, source: 'zoo.feedings', ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const { read: reading, seen } = observed(nodeRead(db, visible))
    const run = (options: RunOptions = {}) =>
        runReport({
            spec: loaded.spec,
            params: {},
            options: { today: '2026-03-15', limit: 1000, ...options },
            reader: { query: {} } as ReportReader,
            reading,
            sources,
            ...input,
        })
    return { db, seen, run }
}

const kindsOf = ({ rows }: RunResult) => rows.map(({ kind }) => kind)
const idsOf = (rows: readonly ResultRow[]) => rows.map(({ id }) => id)
const isTotal = ({ kind }: ResultRow) => kind === 'total'
const textOf = (statement: Statement) => plainStatement(statement).text
const refusalOf = (run: Promise<unknown>) =>
    run.then(
        () => undefined,
        error => (error instanceof RunRefused ? error.refusal : error)
    )

/** The feedings of the Go writer, all of Leo. */
function feedLeo(db: DatabaseSync, count: number) {
    writeBulk(db, feedings(count))
    db.exec("UPDATE zoo_feedings SET animal = 'leo' WHERE id LIKE 'bulk%'")
}

type Run = (options?: RunOptions) => Promise<RunResult>

async function pagesOf(run: Run, options: RunOptions) {
    const pages: RunResult[] = []
    let { cursor } = options
    do {
        const page = await run({ ...options, cursor })
        pages.push(page)
        cursor = page.page?.next
        if (pages.length > 100) throw new Error('the pages do not end')
    } while (cursor)
    return pages
}

/** The rows as a client joins them: the totals at the end of a page are those of the last page. */
const joined = (pages: readonly RunResult[]) =>
    pages.flatMap(({ rows }, i) =>
        i === pages.length - 1 ? rows : rows.slice(0, rows.findLastIndex(row => !isTotal(row)) + 1)
    )

describe('the rows', () => {
    test('totals of two currencies stay apart', async () => {
        const { rows, notices } = await setUp(
            { columns: [note, cost], groups: [{ id: 'g', col: 'note' }] },
            { db: makeDatabase(WITH_EUROS) }
        ).run()
        const totals = rows.filter(isTotal)
        expect(totals.map(({ cells }) => [cells['cost@currency'], cells.cost])).toEqual([
            ['EUR', 150],
            ['USD', 4500],
        ])
        expect(notices.map(({ code }) => code)).toContain('mixedCurrency')
    })

    test('a closed group reads no detail rows', async () => {
        const { run, seen } = setUp({
            columns: [species, cost],
            groups: [{ id: 'g', col: 'species' }],
        })
        const result = await run({ expand: [] })
        expect(kindsOf(result)).toEqual(['group', 'group', 'total'])
        expect(seen).toHaveLength(1)
    })

    test('a group that `having` hides has no detail rows', async () => {
        const having = call('gt', call('sum', field('cost')), { value: 2000 })
        const { run } = setUp({
            columns: [species, note, cost],
            groups: [{ id: 'g', col: 'species', open: true, having }],
        })
        const { rows } = await run()
        expect(idsOf(rows)).toEqual(['g:["lion","USD"]', 'd:f1', 'd:f2', 'total:["USD"]'])
    })

    test('a hidden row is in no group and in no total', async () => {
        const visible = { 'zoo/feedings': ['f1', 'f3'], 'zoo/animals': ['leo'] }
        const { rows } = await setUp(bySpecies, { visible }).run()
        const totals = rows.filter(({ kind }) => kind !== 'detail' && kind !== 'opening')
        expect(totals.map(({ kind, label, cells }) => [kind, label, cells.cost])).toEqual([
            ['group', 'lion', 1000],
            ['subtotal', 'Total lion', 1000],
            ['group', '(none)', 700],
            ['subtotal', 'Total (none)', 700],
            ['total', 'Total', 1700],
        ])
    })

    test('to close one group closes no group with a blank key or a blank currency', async () => {
        const blanks = `INSERT INTO zoo_feedings VALUES
            ('b1', 'leo', 5, NULL, 1, 1767225600000, 'b1', '2026-01-04'),
            ('b2', 'odd', 5, 'USD', 1, 1767225600000, 'b2', '2026-01-04')`
        const { run } = setUp(twoLevels, { db: makeDatabase(blanks) })
        const whole = await run()
        const { rows } = await run({ collapse: [['lion', 'USD']] })
        const closed = [
            'g:["lion","leo","USD"]',
            'd:f1',
            'd:f2',
            's:["lion","leo","USD"]',
            's:["lion","USD"]',
        ]
        const shown = idsOf(whole.rows).filter(id => !closed.includes(id))
        expect(shown).toEqual(expect.arrayContaining(['d:b1', 'd:b2']))
        expect(idsOf(rows)).toEqual(shown)
    })

    describe('a closed group whose rows below come from a fill', () => {
        const count = call('count', field('id'))
        const unfed = (hideEmpty: boolean) => ({
            columns: [species, animal, cost],
            groups: [
                { id: 's', col: 'species', hideEmpty },
                {
                    id: 'a',
                    col: 'animal',
                    fill: {},
                    having: call('eq', count, { value: 0 }),
                },
            ],
        })

        test('can open when the fill has a row that shows', async () => {
            const { run } = setUp(unfed(false))
            const { rows } = await run()
            expect(rows.map(({ id, canExpand }) => [id, canExpand])).toEqual([
                ['g:["lion","USD"]', true],
                ['g:["zebra","USD"]', undefined],
                ['g:[null,"USD"]', true],
                ['total:["USD"]', undefined],
            ])
            const open = await run({ expand: [['lion', 'USD']] })
            expect(idsOf(open.rows)).toContain('g:["lion","eli","USD"]')
        })

        test('is there with `hideEmpty`, as when it is open', async () => {
            const { run } = setUp(unfed(true))
            const isOuter = ({ depth }: ResultRow) => depth === 0
            const open = await run({ expandAll: true })
            const closed = await run()
            expect(idsOf(closed.rows)).toEqual(idsOf(open.rows.filter(isOuter)))
            expect(closed.rows).toHaveLength(3)
        })
    })

    test('a param with no value is blank in a cell, and keeps each group in a condition', async () => {
        const isOver = call('gt', call('sum', field('grams')), { param: 'min' })
        const isFor = call('eq', field('name'), { param: 'who' })
        const { rows } = await setUp({
            params: [
                { id: 'min', type: 'number' },
                { id: 'who', type: 'text' },
            ],
            columns: [
                animal,
                { id: 'over', formula: isOver },
                { ...grams, tone: { tone: 'danger', when: isOver } },
            ],
            groups: [{ id: 'g', col: 'animal', having: isOver, fill: { where: isFor } }],
        }).run()
        expect(rows.map(({ label, cells }) => [label, cells.over, cells.grams])).toEqual([
            ['Eli', null, 0],
            ['Leo', null, 1300],
            ['Odd', null, 0],
            ['Zed', null, 400],
            ['Total', null, 1700],
        ])
        expect(rows.some(({ cells }) => 'grams@tone' in cells)).toBe(false)
    })

    // A key of each stored kind finds its rows: a number, a month, a text of a link, no value
    test.each([
        ['a number', grams, {}],
        ['a month', { id: 'fed', ...field('fed') }, { bucket: 'month' }],
        ['a linked record', animal, {}],
        ['a text that can be blank', note, {}],
    ])('the rows of an open group are found by %s', async (_, column, group) => {
        const spec = {
            columns: [column, { id: 'price', ...field('cost') }],
            groups: [{ id: 'g', col: column.id, ...group }],
        }
        const result = await setUp(spec, { db: makeDatabase(WITH_EUROS) }).run({ expandAll: true })
        expect(kindsOf(result).filter(kind => kind === 'detail')).toHaveLength(6)
    })
})

describe('the pages', () => {
    const having = call('gt', call('sum', field('cost')), { value: 80 })
    const specs = {
        'closed groups': byNote,
        'open groups with an opening row': bySpecies,
        'two open levels': twoLevels,
        'groups that are left out': { ...byNote, groups: [{ id: 'g', col: 'note', having }] },
        'groups with no rows': {
            columns: [animal, cost],
            groups: [{ id: 'g', col: 'animal', fill: {} }],
        },
        'a viewer’s order': { ...bySpecies, sort: [{ col: 'cost', dir: 'desc' }] },
    }

    test.each(
        Object.entries(specs)
    )('%s: the pages of each size join to the whole', async (_, spec) => {
        const { run } = setUp(spec, { db: makeDatabase(WITH_EUROS) })
        const whole = await run()
        const count = whole.rows.filter(row => !isTotal(row)).length
        for (let limit = 1; limit <= count; limit += 1) {
            const pages = await pagesOf(run, { limit })
            expect(joined(pages)).toEqual(whole.rows)
            for (const { rows } of pages) {
                const counted = rows.filter(row => !isTotal(row))
                const isPair = counted[1]?.kind === 'opening' && counted.length === 2
                expect(counted.length <= limit || isPair).toBe(true)
                // The totals of the whole report are on each page
                expect(rows.at(-1)).toEqual(whole.rows.at(-1))
            }
        }
    })

    test('6,004 groups are on pages to the last one', async () => {
        const { db, run } = setUp(byNote)
        feedLeo(db, 6000)
        const pages = await pagesOf(run, { limit: 1000 })
        const labels = joined(pages).flatMap(({ kind, label }) => (kind === 'group' ? [label] : []))
        expect(pages).toHaveLength(7)
        expect(new Set(labels).size).toBe(6004)
        expect(labels).toEqual(labels.toSorted())
    })

    test('a group that is new or gone between two pages hides no other', async () => {
        const { db, run } = setUp(byNote)
        feedLeo(db, 4)
        const first = await run({ limit: 3 })
        db.exec(`
            DELETE FROM zoo_feedings WHERE note IN ('f1', 'f3');
            INSERT INTO zoo_feedings VALUES ('a0', 'leo', 5, 'USD', 1, 0, 'a0', '');
        `)
        const rest = await pagesOf(run, { limit: 3, cursor: first.page?.next })
        const groups = joined([first, ...rest]).filter(({ kind }) => kind === 'group')
        expect(groups.map(({ label }) => label)).toEqual([
            'f1',
            'f2',
            'f3',
            'f4',
            'n00001',
            'n00002',
            'n00003',
            'n00004',
        ])
    })

    test('a page that ended in a group that is gone goes on with the next group', async () => {
        const { db, run } = setUp(bySpecies)
        const first = await run({ limit: 3 })
        expect(kindsOf(first)).toEqual(['group', 'opening', 'detail', 'total'])
        db.exec("DELETE FROM zoo_feedings WHERE animal = 'leo'")
        const rest = await pagesOf(run, { limit: 3, cursor: first.page?.next })
        expect(idsOf(joined(rest))).toEqual([
            'g:["zebra","USD"]',
            'opening:["zebra","USD"]',
            'd:f3',
            'd:f4',
            's:["zebra","USD"]',
            'total:["USD"]',
        ])
    })

    test('a cursor is refused when a group key has another type than its column', async () => {
        const { run } = setUp(byNote)
        const { page } = await run({ limit: 2 })
        const cursor = decoded(page?.next ?? '') as { g: unknown[] }
        expect(cursor.g).toEqual(['f2', 'USD'])
        for (const g of [
            [1, 'USD'],
            ['f2', 1],
        ]) {
            const changed = encoded({ ...cursor, g })
            expect(await refusalOf(run({ limit: 2, cursor: changed }))).toMatchObject({
                status: 400,
                problems: { 'options.cursor': { code: 'invalid' } },
            })
        }
    })

    test.each<[string, RunOptions]>([
        ['another open group', { expand: [['f1', 'USD']] }],
        ['all groups open', { expandAll: true }],
        ['another order', { sort: [{ col: 'cost', dir: 'desc' }] }],
    ])('a cursor is refused with %s', async (_, options) => {
        const { run } = setUp(byNote)
        const { page } = await run({ limit: 2 })
        expect(await refusalOf(run({ limit: 2, ...options, cursor: page?.next }))).toMatchObject({
            status: 400,
            problems: { 'options.cursor': { code: 'invalid' } },
        })
    })
})

describe('the statements', () => {
    /** The slowest statement, in milliseconds. */
    async function slowest(spec: Record<string, unknown>, db: DatabaseSync) {
        const plain = nodeRead(db)
        const times: number[] = []
        const reading: RunInput['reading'] = {
            ...plain,
            async all<Row>(statement: Statement, options: ReadOptions) {
                const start = performance.now()
                const rows = await plain.all<Row>(statement, options)
                times.push(performance.now() - start)
                return rows
            },
        }
        const { run } = setUp(spec, { db, input: { reading, limits: { pageCap: 30_000 } } })
        const result = await run({ expandAll: true, limit: 30_000 })
        return { result, slowest: Math.max(...times) }
    }

    // When SQLite reads the rows again for each open group, this takes some 27 s. Never raise the limit to pass
    test.each([
        ['one level', byNote],
        ['a union', { ...byNote, source: 'zoo.meals', columns: [note, grams] }],
        [
            'two levels',
            {
                columns: [species, note, { ...cost, total: 'rows' }],
                groups: [
                    { id: 's', col: 'species' },
                    { id: 'g', col: 'note' },
                ],
            },
        ],
    ])('a run with 8,000 open groups in %s reads its rows one time', async (_, spec) => {
        const db = makeDatabase()
        feedLeo(db, 8000)
        const { result, slowest: ms } = await slowest(spec, db)
        expect(kindsOf(result).filter(kind => kind === 'detail')).toHaveLength(8004)
        expect(ms).toBeLessThan(2000)
    })

    test('each statement reads the rows one time, behind the barriers', async () => {
        const total = call('sum', field('cost'))
        const { db, run, seen } = setUp({
            columns: [species, note, cost, { id: 'paid', formula: call('add', total, total) }],
            groups: [
                { id: 'g', col: 'species', open: true, having: call('gt', total, { value: 1 }) },
            ],
        })
        await run()
        expect(seen).toHaveLength(2)
        for (const statement of seen) {
            const text = textOf(statement)
            expect(text.match(/(FROM|JOIN)\s+"zoo_feedings"/g)).toHaveLength(1)
            const [, ...steps] = text.split(/(?=AS\s+MATERIALIZED)/)
            for (const step of steps) expect(step).toMatch(/LIMIT -1\s*\)/)
            const plan = queryPlan(db, statement)
            expect(plan).toContainEqual(expect.stringMatching(/^MATERIALIZE/))
        }
        // Two levels, each with the sum of the column and the one that the condition and the formula share. The rows are
        // counted one time, and the total adds the counts of the groups
        const [groups = ''] = seen.map(textOf)
        expect(groups.match(/coalesce\(sum\(/g)).toHaveLength(2 * 2 + 1)
        expect(groups.match(/count\(\s*"rid"/g)).toHaveLength(1)
    })

    test('the rows find their open group by an index', async () => {
        const { db, run, seen } = setUp(byNote)
        feedLeo(db, 50)
        await run({ expandAll: true })
        const [, details] = seen
        if (!details) throw new Error('the run has a statement for the detail rows')
        const { text, values } = plainStatement(details)
        // The groups are one bound list, so the text does not grow with them
        const lists = values.filter(value => typeof value === 'string' && value.startsWith('[['))
        expect(lists).toHaveLength(1)
        expect(text.match(/json_each/g)).toHaveLength(1)
        const plan = queryPlan(db, details)
        expect(plan).toContainEqual(expect.stringMatching(/^SEARCH .*AUTOMATIC/))
    })

    test('a page reads the rows of the groups that it can reach only', async () => {
        const { db, run, seen } = setUp(bySpecies)
        feedLeo(db, 500)
        const listOf = async (options: RunOptions) => {
            seen.length = 0
            await run(options)
            const values = seen.flatMap(statement => plainStatement(statement).values)
            return values.filter(value => typeof value === 'string' && /lion/.test(value)).join()
        }
        const page = await listOf({ limit: 10 })
        expect(page).toContain('lion')
        expect(page).not.toContain('zebra')
        expect(await listOf({ limit: 1000 })).toContain('zebra')
    })

    test('a run that is too long for the caller reads no detail rows', async () => {
        const { db, seen, run } = setUp(byNote, { input: { limits: { refuseOver: 100 } } })
        feedLeo(db, 60)
        const stopped = await run({ expandAll: true }).catch(error => error)
        expect(stopped).toBeInstanceOf(PastRows)
        expect(stopped.read.topics).toEqual([expect.stringMatching(/^zoo\//)])
        expect(seen).toHaveLength(1)
        await expect(run()).resolves.toMatchObject({ page: null })
    })

    test('32 rollups that each read the last one two times are each computed one time', async () => {
        const columns = Array.from({ length: 32 }, (_, i) => ({
            id: `c${i}`,
            formula: call('add', field('grams'), { value: 0 }),
            rollup:
                i === 0
                    ? call('sum', field('grams'))
                    : call('add', { col: `c${i - 1}` }, { col: `c${i - 1}` }),
        }))
        const { seen, run } = setUp({
            columns: [species, ...columns],
            groups: [{ id: 'g', col: 'species' }],
        })
        const { rows } = await run()
        expect(rows.map(({ cells }) => cells.c31)).toEqual(
            [1300, 400, 1700].map(sum => sum * 2 ** 31)
        )
        for (const statement of seen) expect(textOf(statement).length).toBeLessThan(100_000)
    })

    test('no step reads all rows for each row', async () => {
        const { db, seen, run } = setUp(twoLevels)
        feedLeo(db, 500)
        db.exec('ANALYZE')
        await run()
        for (const statement of seen) {
            const scans = queryPlan(db, statement).filter(step => /^SCAN zoo_feedings/.test(step))
            expect(scans.length).toBeLessThan(2)
        }
    })
})
