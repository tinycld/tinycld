import { DatabaseSync } from 'node:sqlite'
import type { FoldOptions } from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    nodeRead,
    plainStatement,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { expect, test } from 'vitest'

// The size of a layout: how often a cell is computed, the largest statement that runs, and how fast a larger one is refused.
// The figures of small layouts are in `corpus.test.ts`.

const meals: ReportSource = {
    key: 'zoo.meals',
    label: 'Meals',
    reads: { collection: 'zoo/meals' },
    fields: [
        { key: 'kind', label: 'Kind', type: 'text' },
        { key: 'day', label: 'Day', type: 'date', textDay: true },
        { key: 'grams', label: 'Grams', type: 'number', aggregates: ['sum'] },
    ],
    links: [],
}

/** One meal of 1 gram for each kind in each month of 2025 and 2026. */
function makeDatabase(kinds: number) {
    const db = new DatabaseSync(':memory:')
    db.exec('CREATE TABLE zoo_meals (id TEXT PRIMARY KEY, kind TEXT, day TEXT, grams INTEGER)')
    const insert = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, 1)')
    for (let kind = 0; kind < kinds; kind++) {
        for (let month = 0; month < 24; month++) {
            const day = `${2025 + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, '0')}-10`
            insert.run(`m${kind}-${month}`, `k${kind}`, day)
        }
    }
    db.exec('CREATE TABLE zoo_foods AS SELECT * FROM zoo_meals')
    return db
}

/** The same rows, for lookups: a statement that reads them has another name in its text. */
const foods: ReportSource = { ...meals, key: 'zoo.foods', reads: { collection: 'zoo/foods' } }
const sources = buildSources([meals, foods], null)
const field = (name: string) => ({ path: [{ field: name }] })
const grams = { id: 'grams', ...field('grams'), aggregate: 'sum' }
const columns = [{ id: 'kind', ...field('kind') }, grams]
const byMonth = { ...field('day'), bucket: 'month', cell: 'grams' }

const subtotal = (id: string) => ({ subtotal: id })
const sum = (args: object[]) => ({ op: 'add', args })
const times = <T>(count: number, one: (i: number) => T) =>
    Array.from({ length: count }, (_, i) => one(i))
const section = (i: number) => ({ section: `s${i}`, title: `S${i}`, key: `k${i}` })
const row = (id: string, formula: object) => ({ row: id, label: id, formula })

const load = (layout: object[], more: object = {}) =>
    loadSpec(
        {
            version: 4,
            source: 'zoo.meals',
            columns,
            groups: [{ id: 'g', col: 'kind' }],
            layout,
            ...more,
        },
        sources.sources
    )

async function run(
    layout: object[],
    more?: object,
    params: Record<string, unknown> = {},
    folds: FoldOptions = {}
) {
    const loaded = load(layout, more)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    const db = makeDatabase(layout.filter(item => 'section' in item).length)
    const { read, seen } = observed(nodeRead(db))
    const result = await runReport({
        spec: loaded.spec,
        params,
        options: { today: '2026-12-15', ...folds },
        reader: { query: {} } as ReportReader,
        reading: read,
        sources,
    })
    const cells = (id: string) => result.rows.find(one => one.id === `c:${id}`)?.cells
    return { ...result, cells, statements: seen.map(statement => plainStatement(statement)) }
}

const lookup = (i: number) => ({
    ...{ op: 'lookup', source: 'zoo.foods', value: field('grams'), pick: 'sum' },
    where: { op: 'eq', args: [field('kind'), { value: `k${i}` }] },
})
const wide = [{ id: 'kind', ...field('kind') }, ...times(36, i => ({ ...grams, id: `c${i}` }))]

test('a lookup in a column of the rows makes no statement of the layout larger', async () => {
    const layout = [section(0), ...times(30, i => row(`r${i}`, { value: i }))]
    const countWith = async (formula: object) => {
        const columns = [...wide, { id: 'more', formula }]
        return (await run(layout, { columns })).statements.length
    }
    expect(await countWith(lookup(0))).toBe(await countWith({ value: 1 }))
})

test.each([
    [10, 1],
    [30, 4],
])('%i rows with a lookup each, in 36 columns, have %i statements', async (rows, reads) => {
    const layout = [section(0), ...times(rows, i => row(`r${i}`, lookup(i)))]
    const { cells, statements } = await run(layout, { columns: wide })
    expect(cells('r0')).toMatchObject({ c0: 24, c35: 24 })
    expect(statements.filter(({ text }) => text.includes('"zoo_foods"'))).toHaveLength(reads)
})

test('with a pivot and one group, a section opens for the computed rows inside it', async () => {
    const inside = { ...row('inside', { value: 1000 }), within: 's0' }
    const runWith = (folds: FoldOptions, layout = [section(0), inside, section(1)]) =>
        run(layout, { pivot: byMonth }, {}, folds)
    const open = await runWith({ expandAll: true })
    const idsOf = ({ rows }: typeof open) => rows.map(({ id }) => id)
    expect(idsOf(open)).toEqual(['g:["k0"]', 'c:inside', 's:["k0"]', 'g:["k1"]', 's:["k1"]'])
    const [first, computed, , second] = open.rows
    expect(first).toMatchObject({ canExpand: true, expanded: true, cells: { grams: 1024 } })
    expect(computed).toMatchObject({ depth: 1, section: 'g:["k0"]', cells: { grams: 1000 } })
    expect(second?.canExpand).toBeUndefined()
    expect(open.page).toBeNull()
    // The meals of the section are in the columns, so nothing reads them one by one
    const without = await runWith({ expandAll: true }, [section(0), section(1)])
    expect(open.statements).toHaveLength(without.statements.length)

    const closed = await runWith({ expandAll: true, collapse: [['k0']] })
    expect(idsOf(closed)).toEqual(['g:["k0"]', 's:["k0"]', 'g:["k1"]', 's:["k1"]'])
    expect(closed.rows[0]).toMatchObject({ canExpand: true, cells: { grams: 1024 } })
    expect(closed.rows[0]?.expanded).toBeUndefined()
})

/** Each row reads the one above it. */
const chain = (count: number) => times(count, i => row(`r${i}`, subtotal(i ? `r${i - 1}` : 's0')))

const MARK = 4711

test('a cell that later rows read is computed one time', async () => {
    const layout = [
        section(0),
        row('a', sum([subtotal('s0'), { value: MARK }])),
        ...times(10, i => row(`r${i}`, sum(times(20, () => subtotal('a'))))),
    ]
    const { cells, statements } = await run(layout)
    expect(cells('r9')).toMatchObject({ grams: 20 * (24 + MARK) })
    expect(statements.flatMap(({ values }) => values).filter(value => value === MARK)).toHaveLength(
        1
    )
})

test('also a cell that a derived column of each later row reads', async () => {
    const more = {
        columns: [
            ...columns,
            {
                id: 'twice',
                detail: 'blank',
                formula: { op: 'mul', args: [{ col: 'grams' }, { value: 2 }] },
            },
        ],
    }
    const layout = [
        section(0),
        row('a', sum([subtotal('s0'), { value: MARK }])),
        ...times(4, i => row(`r${i}`, sum(times(10, () => subtotal(i ? `r${i - 1}` : 'a'))))),
    ]
    const { cells, statements } = await run(layout.slice(0, 4), more)
    expect(cells('r1')).toMatchObject({ grams: 100 * (24 + MARK), twice: 200 * (24 + MARK) })
    expect(statements.flatMap(({ values }) => values).filter(value => value === MARK)).toHaveLength(
        1
    )
})

/** 20 sections and 20 computed rows. Each computed row adds a section to the row above it, and each fifth one starts again. */
const fortyLines = [
    ...times(20, section),
    ...times(20, i =>
        row(`r${i}`, sum([subtotal(`s${i}`), subtotal(i % 5 ? `r${i - 1}` : `s${i + 1}`)]))
    ),
]
const period = (year: number) => ({
    op: 'sum',
    args: [
        {
            op: 'if',
            args: [
                { op: 'eq', args: [{ op: 'year', args: [field('day')] }, { value: year }] },
                field('grams'),
                { value: null },
            ],
        },
    ],
})

test('a statement of 40 lines runs with a column for each month and one to compare with', async () => {
    const more = {
        columns: [...columns, { id: 'before', formula: period(2025) }],
        params: [{ id: 'year', type: 'dateRange', label: 'Year' }],
        pivot: { ...byMonth, range: 'year' },
    }
    const { cells } = await run(fortyLines, more, {
        year: { from: '2026-01-01', to: '2026-12-31' },
    })
    const months = Object.fromEntries(times(12, i => [`grams.p${i}`, 6]))
    expect(cells('r19')).toMatchObject({ ...months, before: 6 * 12 })
})

test.each([
    ['200 lines with 24 months', times(199, i => row(`r${i}`, subtotal('s0'))), { pivot: byMonth }],
    ['130 rows, where each reads the one above it', chain(130), {}],
])('%s run', async (_, rows, more) => {
    const { cells } = await run([section(0), ...rows], more)
    const wanted = 'pivot' in more ? { 'grams.p0': 1, 'grams.p23': 1 } : { grams: 24 }
    expect(cells(`r${rows.length - 1}`)).toMatchObject(wanted)
})

/** Each row reads the one above it two times, so the size doubles with each. */
const doubled = (count: number) =>
    times(count, i =>
        row(`d${i}`, i ? sum([subtotal(`d${i - 1}`), subtotal(`d${i - 1}`)]) : subtotal('s0'))
    )

test('the refusal names the columns of the pivot when fewer of them help', () => {
    const layout = [
        section(0),
        section(1),
        ...times(40, i => row(`r${i}`, sum([subtotal(i ? `r${i - 1}` : 's0'), subtotal('s1')]))),
    ]
    const textOf = (pivot?: object) => JSON.stringify(load(layout, pivot && { pivot }))
    expect(textOf(byMonth)).toContain('fewer earlier rows, or lower maxColumns of the pivot')
    expect(textOf({ ...byMonth, maxColumns: 5 })).not.toContain('too large')
    expect(textOf()).not.toContain('too large')
})

test.each([
    ['more rows that read the one above', [section(0), ...chain(199)]],
    ['30 rows that double', [section(0), ...doubled(30)]],
    [
        '40 rows that read a large one',
        [section(0), ...doubled(9), ...times(40, i => row(`w${i}`, subtotal('d8')))],
    ],
    [
        '190 rows that read a large one',
        [section(0), ...doubled(9), ...times(190, i => row(`w${i}`, subtotal('d8')))],
    ],
])('a layout with %s is refused at once', (_, layout) => {
    const start = performance.now()
    const loaded = load(layout)
    expect(performance.now() - start).toBeLessThan(2000)
    expect(JSON.stringify('refusal' in loaded && loaded.refusal)).toContain('too large')
})
