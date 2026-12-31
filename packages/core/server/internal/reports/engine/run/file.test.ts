import { DatabaseSync } from 'node:sqlite'
import type { Read } from '@tinycld/core/server/internal/reports/engine/read'
import { openReport } from '@tinycld/core/server/internal/reports/engine/run/file'
import { PastRows } from '@tinycld/core/server/internal/reports/engine/run/grouped'
import type { RunInput } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import {
    toldBy,
    wholeFile,
    wholeRun,
} from '@tinycld/core/server/internal/reports/engine/testing/whole-file'
import { TooLarge } from '@tinycld/core/server/internal/reports/packed'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

// How the report for a file reads: one statement for its groups, one for its detail rows, and a part of them in memory. The
// corpus test compares the rows of each recorded report.

const MEALS = 450

let db: DatabaseSync
beforeAll(() => {
    db = new DatabaseSync(':memory:')
    db.exec(`
        CREATE TABLE zoo_pens (id TEXT PRIMARY KEY, name TEXT) STRICT;
        CREATE TABLE zoo_meals (id TEXT PRIMARY KEY, pen TEXT, note TEXT, cost INTEGER, currency TEXT) STRICT;
        CREATE INDEX meals_pen ON zoo_meals (pen);`)
    const pen = db.prepare('INSERT INTO zoo_pens VALUES (?, ?)')
    const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, ?, ?)')
    for (let i = 0; i < MEALS; i++) {
        const n = String(i).padStart(5, '0')
        pen.run(`p${n}`, `Pen ${n}`)
        meal.run(`m${n}`, `p${n}`, `n${n}`, i, i === 7 ? 'EUR' : 'USD')
    }
})
afterAll(() => db.close())

const PENS: ReportSource = {
    key: 'zoo.pens',
    label: 'Pens',
    reads: { collection: 'zoo/pens' },
    fields: [{ key: 'name', label: 'Name', type: 'text' }],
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
const ZOO: ReportSource[] = [
    PENS,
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

function inputOf(spec: object, reading: Read = nodeRead(db)): RunInput {
    const sources = buildSources(ZOO, null)
    const loaded = loadSpec({ version: 4, source: 'zoo.meals', ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    return {
        spec: loaded.spec,
        params: {},
        options: { today: '2026-03-15', expandAll: true },
        reader: { query: {} } as ReportReader,
        reading,
        sources,
    }
}

const field = (...path: string[]) => ({
    path: path.map((name, i) => (i === path.length - 1 ? { field: name } : { link: name })),
})
const note = { id: 'note', ...field('note') }
const sum = { id: 'cost', ...field('cost'), aggregate: 'sum' }
const byNote = {
    columns: [note, sum],
    groups: [{ id: 'g', col: 'note', subtotals: true }],
    sort: [{ col: 'cost' }],
}
/** A group row, its detail row and its subtotal for each note, and the totals of two currencies. */
const BY_NOTE = 3 * MEALS + 2

describe('the statements of a file', () => {
    const countOf = async (spec: object) => {
        const { read, seen } = observed(nodeRead(db))
        const { told, result } = await wholeFile(inputOf(spec, read))
        expect(result).toEqual(await wholeRun(inputOf(spec)))
        expect(told).toEqual(toldBy(result))
        return { statements: seen.length, rows: told.count }
    }

    test('are one for the groups with the totals, and one for all detail rows', async () => {
        expect(await countOf(byNote)).toEqual({ statements: 2, rows: BY_NOTE })
    })

    test('are one for the totals and one for the rows of a report with no groups', async () => {
        const flat = { columns: [note, sum], sort: [{ col: 'note' }] }
        expect(await countOf(flat)).toEqual({ statements: 2, rows: MEALS + 2 })
    })

    test('have one more when only the detail rows tell their currencies', async () => {
        const isOfPen = {
            op: 'eq',
            args: [{ path: [{ link: 'pen' }] }, { outer: [{ field: 'id' }] }],
        }
        const value = field('cost')
        const fed = { op: 'lookup', source: 'zoo.meals', value, where: isOfPen, pick: 'sum' }
        const flat = {
            source: 'zoo.pens',
            columns: [
                { id: 'name', ...field('name') },
                { id: 'fed', formula: fed },
            ],
            sort: [{ col: 'name' }],
            noTotal: true,
        }
        expect(await countOf(flat)).toEqual({ statements: 3, rows: MEALS })
        expect((await wholeFile(inputOf(flat))).told.twoCurrencies).toEqual(new Set(['fed']))
    })

    test('select only what the file shows', async () => {
        const names: string[][] = []
        const reading = nodeRead(db)
        const read: Read = {
            ...reading,
            async *stream<R>(...given: Parameters<Read['stream']>) {
                for await (const batch of reading.stream<R>(...given)) {
                    names.push(Object.keys(batch[0] ?? {}))
                    yield batch
                }
            },
        }
        const spec = { ...byNote, detail: { open: { value: 'zoo/pens' } } }
        await wholeFile(inputOf(spec, read))
        // The id, the currency of the totals, the place of the group, the note, and the cost with its currency
        expect(names.at(-1)).toEqual(['rid', 'cur0', 'leaf', 'd0', 'd1', 'k1'])
    })
})

// Many groups take more than the second that a call has with no wait
test('each slow group gets a new turn, before the first row and in the rows', async () => {
    let now = 0
    vi.spyOn(Date, 'now').mockImplementation(() => {
        now += 60
        return now
    })
    const timers = vi.spyOn(globalThis, 'setTimeout')
    try {
        const file = await openReport(inputOf(byNote), BY_NOTE)
        const before = timers.mock.calls.length
        expect(before).toBeGreaterThan(MEALS)
        for await (const rows of file.rows()) expect(rows).toBeDefined()
        expect(timers.mock.calls.length - before).toBeGreaterThan(MEALS)
    } finally {
        vi.restoreAllMocks()
    }
})

describe('the most rows of a file', () => {
    test('are all in the file, and with one more it reads no detail row', async () => {
        const { told } = await wholeFile(inputOf(byNote), BY_NOTE)
        expect(told.count).toBe(BY_NOTE)
        const { read, seen } = observed(nodeRead(db))
        await expect(openReport(inputOf(byNote, read), BY_NOTE - 1)).rejects.toThrow(PastRows)
        expect(seen).toHaveLength(1)
    })

    test('count the child rows', async () => {
        const nest = {
            source: 'zoo.pens',
            columns: [
                { id: 'name', ...field('name') },
                { id: 'fed', path: [{ link: 'meals', mode: 'nest' }, { field: 'note' }] },
            ],
            noTotal: true,
        }
        const { told } = await wholeFile(inputOf(nest), 2 * MEALS)
        expect(told.count).toBe(2 * MEALS)
        await expect(openReport(inputOf(nest), 2 * MEALS - 1)).rejects.toThrow(PastRows)
    })
})

describe('child rows', () => {
    const nest = {
        source: 'zoo.pens',
        columns: [
            { id: 'name', ...field('name') },
            { id: 'fed', path: [{ link: 'meals', mode: 'nest' }, { field: 'note' }] },
        ],
        sort: [{ col: 'name' }],
        noTotal: true,
    }
    const withMeals = async (perPen: number, pens: number, run: () => Promise<void>) => {
        db.exec('BEGIN')
        const meal = db.prepare('INSERT INTO zoo_meals VALUES (?, ?, ?, ?, ?)')
        for (let i = 0; i < perPen * pens; i++) {
            const pen = `p${String(i % pens).padStart(5, '0')}`
            meal.run(`x${i}`, pen, `x${i}`, 1, 'USD')
        }
        try {
            await run()
        } finally {
            db.exec('ROLLBACK')
        }
    }

    test('are all in the file when the rows of one batch have too many for one read', () =>
        withMeals(20, MEALS, async () => {
            const { told, result } = await wholeFile(inputOf(nest))
            expect(told.count).toBe(22 * MEALS)
            expect(result).toEqual(await wholeRun(inputOf(nest)))
        }))

    test('are refused when one row has too many of them, and none is left out', () =>
        withMeals(4000, 1, async () => {
            const refusal = openReport(inputOf(nest), 50_000)
            await expect(refusal).rejects.toThrow(TooLarge)
            // A shorter period does not help: the text names what is too much
            await expect(refusal).rejects.toThrow(
                'One row of this report has too many child rows for a file.'
            )
        }))
})

describe('the end of a file', () => {
    test('is an error when the detail rows are not those that the groups count', async () => {
        const reading = nodeRead(db)
        for (const [name, change] of Object.entries({
            fewer: (rows: unknown[]) => rows.slice(1),
            more: (rows: unknown[]) => [...rows, rows.at(-1)],
        })) {
            const read: Read = {
                ...reading,
                async *stream<R>(...given: Parameters<Read['stream']>) {
                    for await (const batch of reading.stream<R>(...given)) {
                        const isDetail = Object.hasOwn(batch[0] ?? {}, 'leaf')
                        yield (isDetail ? change(batch) : batch) as R[]
                    }
                },
            }
            await expect(wholeFile(inputOf(byNote, read)), name).rejects.toThrow('detail rows')
        }
    })

    test('closes the statement when the reader takes no more rows', async () => {
        const reading = nodeRead(db)
        const closed: string[] = []
        const read: Read = {
            ...reading,
            async *stream<R>(...given: Parameters<Read['stream']>) {
                try {
                    yield* reading.stream<R>(...given)
                } finally {
                    closed.push('closed')
                }
            },
        }
        const file = await openReport(inputOf(byNote, read), 50_000)
        const rows = file.rows()
        expect((await rows.next()).value?.length).toBeGreaterThan(0)
        expect(closed).toHaveLength(1)
        await rows.return(undefined)
        expect(closed).toHaveLength(2)
    })
})
