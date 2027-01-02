import { DatabaseSync } from 'node:sqlite'
import type {
    Read,
    ReadOptions,
    StreamOptions,
} from '@tinycld/core/server/internal/reports/engine/read'
import { GroupStream } from '@tinycld/core/server/internal/reports/engine/run/group-stream'
import type { RunInput } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { Statement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import { toldBy, wholeFile } from '@tinycld/core/server/internal/reports/engine/testing/whole-file'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

// A report with many groups takes its rows from the stream of its groups. Its file is that of a report with few groups: each
// case here is read in both ways.

/** More entries than one window of detail rows. */
const ENTRIES = 700
const BIG = 950

let db: DatabaseSync
beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`
        CREATE TABLE zoo_pens (id TEXT PRIMARY KEY, name TEXT, opening INTEGER) STRICT;
        CREATE TABLE zoo_meals (id TEXT PRIMARY KEY, pen TEXT, note TEXT, cost INTEGER, currency TEXT) STRICT;
        CREATE INDEX meals_pen ON zoo_meals (pen);`)
    const pen = db.prepare('INSERT INTO zoo_pens VALUES (?, ?, ?)')
    const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, ?, ?)')
    let at = 0
    const feed = (to: string, cost: number, currency: string) => {
        const id = `m${String(at++).padStart(6, '0')}`
        // Equal notes, so that rows have equal sort values
        meal.run(id, to, `n${cost % 3}`, cost, currency)
    }
    for (let i = 0; i < ENTRIES; i++) {
        const id = `p${String(i).padStart(5, '0')}`
        // Equal names, so that groups have equal sort values
        pen.run(id, `Pen ${i % 50}`, i)
        // One pen of seven has no meal
        if (i % 7 === 3) continue
        for (let j = 0; j <= i % 4; j++) feed(id, i + j, i === 11 ? 'EUR' : 'USD')
    }
    pen.run('pbig', 'Pen 20', 5)
    for (let i = 0; i < BIG; i++) feed('pbig', i % 40, 'USD')
})
afterAll(() => db.close())

const ZOO: ReportSource[] = [
    {
        key: 'zoo.pens',
        label: 'Pens',
        reads: { collection: 'zoo/pens' },
        fields: [
            { key: 'name', label: 'Name', type: 'text' },
            { key: 'opening', label: 'Opening', type: 'number' },
        ],
        links: [],
    },
    {
        key: 'zoo.meals',
        label: 'Meals',
        reads: { collection: 'zoo/meals' },
        fields: [
            { key: 'note', label: 'Note', type: 'text' },
            { key: 'currency', label: 'Currency', type: 'text' },
            {
                key: 'cost',
                label: 'Cost',
                type: 'money',
                currency: 'currency',
                aggregates: ['sum'],
            },
        ],
        links: [
            { key: 'pen', label: 'Pen', target: 'zoo.pens', cardinality: 'toOne', field: 'pen' },
        ],
    },
]

function inputOf(spec: object, visible?: Record<string, string[]>): RunInput {
    const sources = buildSources(ZOO, null)
    const loaded = loadSpec({ version: 4, source: 'zoo.meals', ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    return {
        spec: loaded.spec,
        params: {},
        options: { today: '2026-03-15', expandAll: true },
        reader: { query: {} } as ReportReader,
        reading: nodeRead(db, visible),
        sources,
    }
}

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i === path.length - 1 ? { field: name } : { link: name })),
})
const columns = [
    { id: 'pen', path: [{ link: 'pen' }], labelField: 'name' },
    { id: 'note', ...field('note') },
    { id: 'cost', ...field('cost'), aggregate: 'sum' },
]
const journal = {
    columns,
    groups: [{ id: 'g', col: 'pen', open: true, subtotals: true }],
    sort: [{ formula: field('pen', 'name') }, { col: 'note' }],
}
/** A ledger: an opening row, and a running value in each group. */
const balance = { op: 'runningSum', args: [field('cost')] }
const ledger = {
    ...journal,
    columns: [
        ...columns,
        { id: 'balance', formula: balance, rollup: { op: 'sum', args: [field('cost')] } },
    ],
    groups: [
        {
            id: 'g',
            col: 'pen',
            open: true,
            subtotals: true,
            opening: { label: 'Before', cells: { balance: { op: 'sum', args: [field('cost')] } } },
        },
    ],
}
const filled = { ...journal, groups: [{ ...journal.groups[0], fill: {} }] }

/** Two levels, each with its own rows: a pen with its balance, then the notes of the pen. */
const nested = {
    ...ledger,
    groups: [...ledger.groups, { id: 'n', col: 'note', open: true, subtotals: true }],
    sort: [{ formula: field('pen', 'name') }],
}

const cases = { journal, ledger, filled, nested }

describe('a file of many groups', () => {
    test('has one statement for its groups and one for each window of detail rows', async () => {
        const { read, seen } = observed(nodeRead(db))
        await wholeFile({ ...inputOf(journal), reading: read }, undefined, 5)
        // The groups, their classes, and more than one window
        expect(seen.length).toBeGreaterThan(3)
    })

    for (const [name, spec] of Object.entries(cases)) {
        test(`is that of few groups: ${name}`, async () => {
            const kept = await wholeFile(inputOf(spec))
            const streamed = await wholeFile(inputOf(spec), undefined, 5)
            expect(kept.result.rows.length).toBeGreaterThan(ENTRIES)
            expect(streamed).toEqual(kept)
        })
    }

    /** Runs with the rows of the meals changed, and puts them back. */
    const withMeals = async (change: string, run: () => Promise<void>) => {
        db.exec('BEGIN')
        try {
            db.exec(change)
            await run()
        } finally {
            db.exec('ROLLBACK')
        }
    }

    // The order of two such codes in SQL is not that of their texts in the code
    test('has each group when a currency code starts with another one', () =>
        withMeals(
            `UPDATE zoo_meals SET currency = 'USD !' WHERE pen IN ('p00001', 'p00002')`,
            async () => {
                const kept = await wholeFile(inputOf(journal))
                expect(await wholeFile(inputOf(journal), undefined, 5)).toEqual(kept)
            }
        ))

    test('tells the currencies of the rows that it has, and of no hidden group', () =>
        // The only other currency is in the row that sorts last, and a group before it is hidden
        withMeals(
            `UPDATE zoo_meals SET currency = 'USD';
             UPDATE zoo_meals SET currency = 'EUR', note = 'zz' WHERE id =
                 (SELECT max(id) FROM zoo_meals WHERE pen = 'p00699')`,
            async () => {
                const count = { op: 'count', args: [field('note')] }
                const isOwn = {
                    op: 'eq',
                    args: [{ path: [{ field: 'id' }] }, { outer: [{ field: 'id' }] }],
                }
                const value = field('cost')
                const own = { op: 'lookup', source: 'zoo.meals', value, where: isOwn, pick: 'sum' }
                const spec = {
                    // No total has the currency of this amount
                    columns: [columns[0], columns[1], { id: 'own', formula: own }],
                    noTotal: true,
                    groups: [
                        {
                            id: 'g',
                            col: 'pen',
                            open: true,
                            having: { op: 'gt', args: [count, { value: 1 }] },
                        },
                    ],
                    sort: [{ col: 'note' }],
                }
                const kept = await wholeFile(inputOf(spec))
                expect(kept.told).toEqual(toldBy(kept.result))
                expect(kept.told.twoCurrencies).toEqual(new Set(['own']))
                expect(await wholeFile(inputOf(spec), undefined, 5)).toEqual(kept)
            }
        ))

    // With no meal, the totals have the currencies of the sources
    test('has its added groups when no row is in the report', () =>
        withMeals('DELETE FROM zoo_meals', async () => {
            const kept = await wholeFile(inputOf(filled))
            expect(await wholeFile(inputOf(filled), undefined, 5)).toEqual(kept)
        }))

    // An inlined group shows no row, so the assembly takes many group rows between two rows of the file
    test('has each group after a long run of inlined groups', async () => {
        const count = { op: 'count', args: [field('note')] }
        const below = (most: number) => ({ op: 'lt', args: [count, { value: most }] })
        const level = (id: string) => ({ id, col: id, open: true })
        const spec = {
            columns: [...columns, { id: 'currency', ...field('currency') }],
            groups: [
                { ...level('pen'), inline: below(4) },
                { ...level('note'), inline: below(2) },
                { ...level('currency'), having: { op: 'gt', args: [count, { value: 1 }] } },
            ],
        }
        const kept = await wholeFile(inputOf(spec))
        expect(await wholeFile(inputOf(spec), undefined, 5)).toEqual(kept)
    })

    /** A read that knows which of its streams are open. */
    const counted = () => {
        const open = new Set<object>()
        const inner = nodeRead(db)
        const reading: Read = {
            all: (statement, options) => inner.all(statement, options),
            collections: () => inner.collections(),
            async *stream<R>(statement: Statement, options: StreamOptions) {
                const own = {}
                open.add(own)
                try {
                    yield* inner.stream<R>(statement, options)
                } finally {
                    open.delete(own)
                }
            },
        }
        return { reading, open }
    }

    test('leaves no statement open', async () => {
        const { reading, open } = counted()
        await wholeFile({ ...inputOf(journal), reading }, undefined, 5)
        expect(open.size).toBe(0)
    })

    // Such a group has no row and nothing under it, however many of them come one after another
    test('keeps no inlined group that has no group under it', async () => {
        let given = 0
        async function* answers() {
            yield [{ lvl: 0 }]
            for (let i = 0; i < 10_000; i++) {
                given += 1
                yield [{ lvl: 1, inl: 1 }]
            }
        }
        const stream = new GroupStream(answers(), 0, () => 0)
        await stream.ahead()
        expect(given).toBe(10_000)
        expect(stream.pending).toBe(0)
    })

    // A page of a window has its sort values, and a file with few groups has none
    test('has a long text that it also sorts by', () =>
        withMeals(
            `UPDATE zoo_meals SET note = hex(zeroblob(150000))
             WHERE id = (SELECT min(id) FROM zoo_meals WHERE pen = 'pbig')`,
            async () => {
                const kept = await wholeFile(inputOf(journal))
                expect(await wholeFile(inputOf(journal), undefined, 5)).toEqual(kept)
            }
        ))

    // An answer is in the memory of a call as a whole
    test('takes no more text in one answer than a window has', () =>
        withMeals(
            // Short rows first, then long ones
            `UPDATE zoo_meals SET note = hex(zeroblob(4000)) WHERE pen >= 'p00300'`,
            async () => {
                const inner = nodeRead(db)
                let most = 0
                const reading: Read = {
                    stream: (statement, options) => inner.stream(statement, options),
                    collections: () => inner.collections(),
                    async all<R>(statement: Statement, options: ReadOptions) {
                        const rows = await inner.all<R>(statement, options)
                        most = Math.max(most, JSON.stringify(rows).length)
                        return rows
                    },
                }
                const streamed = await wholeFile({ ...inputOf(journal), reading }, undefined, 5)
                // One window of text, and the row that goes past it
                expect(most).toBeLessThan(1.5 * 1024 * 1024)
                expect(streamed).toEqual(await wholeFile(inputOf(journal)))
            }
        ))

    test('leaves no statement open when a group is too long', () =>
        withMeals(
            `UPDATE zoo_pens SET name = hex(zeroblob(300000)) WHERE id = 'p00600'`,
            async () => {
                const { reading, open } = counted()
                const spec = { ...journal, sort: [{ col: 'note' }] }
                await expect(
                    wholeFile({ ...inputOf(spec), reading }, undefined, 5000)
                ).rejects.toThrow()
                expect(open.size).toBe(0)
            }
        ))

    test('has long texts in its detail rows', () =>
        withMeals(`UPDATE zoo_meals SET note = note || hex(zeroblob(4000))`, async () => {
            const kept = await wholeFile(inputOf(journal))
            expect(await wholeFile(inputOf(journal), undefined, 5)).toEqual(kept)
        }))

    test('has only the rows that the reader may see, in its groups and in its detail rows', async () => {
        const all = db.prepare('SELECT id FROM zoo_meals ORDER BY id').all()
        const ids = all.map(row => String(row.id))
        const visible = { 'zoo/meals': ids.filter((_, i) => i % 3 !== 0) }
        const kept = await wholeFile(inputOf(ledger, visible))
        const streamed = await wholeFile(inputOf(ledger, visible), undefined, 5)
        expect(kept.result.rows.length).toBeLessThan(
            (await wholeFile(inputOf(ledger))).result.rows.length
        )
        expect(streamed).toEqual(kept)
    })
})
