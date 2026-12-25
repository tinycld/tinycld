import { DatabaseSync } from 'node:sqlite'
import { type RunOptions, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    nodeRead,
    type Visible,
} from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import type { ReportReader, ReportSource } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { CellValue } from '@tinycld/core/shared/internal/reports/types'
import { describe, expect, test } from 'vitest'

// Lookups where the recorded runs have no case: a key that is blank, empty, hidden or gone, and amounts whose currencies differ
// or are not set.

const aggregates = ['sum', 'count'] as const
const amount = { type: 'money', currency: 'currency', aggregates: [...aggregates] } as const
const stalls: ReportSource = {
    key: 'zoo.stalls',
    label: 'Stalls',
    reads: { collection: 'zoo/stalls' },
    fields: [
        { key: 'note', label: 'Note', type: 'text' },
        { key: 'currency', label: 'Currency', type: 'text' },
        { key: 'cost', label: 'Cost', ...amount },
    ],
    links: [
        {
            key: 'bills',
            label: 'Bills',
            target: 'zoo.bills',
            cardinality: 'toMany',
            backField: 'stall',
        },
    ],
}
const bills: ReportSource = {
    key: 'zoo.bills',
    label: 'Bills',
    reads: { collection: 'zoo/bills' },
    fields: [
        { key: 'kind', label: 'Kind', type: 'select', options: [{ value: 'food', label: 'Food' }] },
        { key: 'word', label: 'Word', type: 'text' },
        {
            key: 'currency',
            label: 'Currency',
            type: 'text',
            sameCurrencyAs: 'zoo.stalls.currency',
        },
        { key: 'amount', label: 'Amount', ...amount },
        { key: 'rate', label: 'Rate', type: 'number' },
    ],
    links: [
        {
            key: 'stall',
            label: 'Stall',
            target: 'zoo.stalls',
            cardinality: 'toOne',
            field: 'stall',
        },
    ],
}
const sources = buildSources([stalls, bills], null)

type Row = readonly CellValue[]

/** `stalls`: id, note, cost, currency. `bills`: id, stall, kind, word, amount, currency, rate. */
function makeDatabase(rows: { stalls: readonly Row[]; bills: readonly Row[] }) {
    const db = new DatabaseSync(':memory:')
    db.exec(`
        CREATE TABLE zoo_stalls (id TEXT PRIMARY KEY, note TEXT, cost INTEGER, currency TEXT) STRICT;
        CREATE TABLE zoo_bills (
            id TEXT PRIMARY KEY, stall TEXT, kind TEXT, word TEXT, amount INTEGER, currency TEXT, rate INTEGER
        ) STRICT;
        CREATE INDEX bills_stall ON zoo_bills (stall);
        CREATE INDEX bills_kind ON zoo_bills (kind);`)
    const values = (row: Row) =>
        row.map(value => (typeof value === 'boolean' ? Number(value) : value))
    for (const row of rows.stalls)
        db.prepare('INSERT INTO zoo_stalls VALUES (?, ?, ?, ?)').run(...values(row))
    for (const row of rows.bills)
        db.prepare('INSERT INTO zoo_bills VALUES (?, ?, ?, ?, ?, ?, ?)').run(...values(row))
    return db
}

async function run(
    db: DatabaseSync,
    spec: Record<string, unknown>,
    { visible, options }: { visible?: Visible; options?: RunOptions } = {}
) {
    const loaded = loadSpec({ version: 4, source: 'zoo.stalls', ...spec }, sources.sources)
    if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
    return runReport({
        spec: loaded.spec,
        params: {},
        options: { today: '2026-03-15', ...options },
        reader: { query: {} } as ReportReader,
        reading: nodeRead(db, visible),
        sources,
    })
}

const field = (name: string) => ({ path: [{ field: name }] })
const outer = (name: string) => ({ outer: [{ field: name }] })
const call = (op: string, ...args: object[]) => ({ op, args })
const lookUp = (pick: string, value: object, where: object) => ({
    op: 'lookup',
    source: 'zoo.bills',
    pick,
    value,
    where,
})
const link = { path: [{ link: 'stall' }] }
const ofStall = call('eq', link, outer('id'))
const billed = lookUp('sum', field('amount'), ofStall)
const note = { id: 'note', ...field('note') }
const BLANK_TEXT = 'A looked-up total mixes currencies, so it shows no value.'

describe('a lookup by a link, a select or a text', () => {
    const VALUES = [null, '', 'seen', 'hidden', 'gone', 'food', 'other']
    const db = (notes: readonly CellValue[]) =>
        makeDatabase({
            stalls: [
                ...notes.map((text, i) => [`n${i}`, text, 1, 'USD']),
                ['seen', 'a record', 1, 'USD'],
                ['hidden', 'a record', 1, 'USD'],
            ],
            // Each value one time in each field
            bills: VALUES.map((value, i) => [`b${i}`, value, value, value, 1, 'USD', 1]),
        })
    const count = (key: object) => lookUp('count', field('rate'), call('eq', key, outer('note')))
    const spec = {
        columns: [
            note,
            { id: 'link', formula: count(link) },
            { id: 'select', formula: count(field('kind')) },
            { id: 'text', formula: count(field('word')) },
        ],
        filter: call('ne', field('note'), { value: 'a record' }),
        noTotal: true,
    }
    const visible = {
        'zoo/stalls': ['seen', ...VALUES.map((_, i) => `n${i}`)],
    }
    const found = async (notes: readonly CellValue[]) => {
        const { rows } = await run(db(notes), spec, { visible })
        return Object.fromEntries(rows.map(({ id, cells }) => [id, cells]))
    }

    test('gives each row the same count beside each other row', async () => {
        const alone = new Map<CellValue, unknown>()
        for (const value of VALUES) alone.set(value, (await found([value]))['d:n0'])
        // The blank links are the null, the empty one, the hidden ones and those that are gone
        expect(alone.get(null)).toEqual({ note: null, link: 6, select: 2, text: 1 })
        expect(alone.get('seen')).toEqual({ note: 'seen', link: 1, select: 1, text: 1 })
        expect(alone.get('hidden')).toEqual({ note: 'hidden', link: 0, select: 1, text: 1 })
        for (const one of VALUES) {
            for (const other of VALUES) {
                const both = await found([one, other])
                expect(both).toEqual({ 'd:n0': alone.get(one), 'd:n1': alone.get(other) })
            }
        }
    })
})

describe('a value over more rows, with an amount of two currencies in it', () => {
    const db = makeDatabase({
        stalls: [
            ['s1', '1', 1, 'USD'],
            ['s2', '2', 1, 'USD'],
            ['s3', '3', 1, 'USD'],
        ],
        bills: [
            ['b1', 's1', null, null, 100, 'USD', 1],
            ['b2', 's2', null, null, 10, 'USD', 1],
            ['b3', 's2', null, null, 20, 'ZAR', 1],
            ['b4', 's3', null, null, 100, 'USD', 1],
        ],
    })
    const sort = [{ col: 'note' }]
    const cases = [
        ['runningSum', [100, null, null]],
        ['percentOfParent', [null, null, null]],
        ['percentOfTotal', [null, null, null]],
    ] as const

    test.each(cases)('%s of the detail rows is blank and has a notice', async (op, wanted) => {
        const formula = { ...call(op, billed), ...(op !== 'runningSum' && { scale: 0 }) }
        const spec = { columns: [note, { id: 'x', formula }], sort }
        for (const limit of [1000, 2]) {
            const { rows, notices } = await run(db, spec, { options: { limit } })
            const cells = rows.filter(({ kind }) => kind === 'detail').map(row => row.cells.x)
            expect(cells).toEqual(wanted.slice(0, limit))
            expect(notices).toMatchObject([{ message: BLANK_TEXT, columns: ['x'] }])
        }
    })

    test.each(cases)('%s of the groups is blank and has a notice', async (op, wanted) => {
        const rollup = {
            ...call(op, call('sum', billed)),
            ...(op !== 'runningSum' && { scale: 0 }),
        }
        const spec = {
            columns: [note, { id: 'x', formula: rollup }],
            groups: [{ id: 'g', col: 'note' }],
            sort,
        }
        const { rows, notices } = await run(db, spec, { options: { expand: [] } })
        const cells = rows.filter(({ kind }) => kind === 'group').map(row => row.cells.x)
        expect(cells).toEqual(wanted)
        expect(notices).toMatchObject([{ message: BLANK_TEXT, columns: ['x'] }])
    })
})

describe('an amount of the row around a lookup', () => {
    const db = makeDatabase({
        stalls: [
            ['s1', 'a', 100, 'USD'],
            ['s2', 'a', 200, 'USD'],
            ['s3', 'b', 300, 'EUR'],
        ],
        bills: ['s1', 's2', 's3'].map((stall, i) => [`b${i}`, stall, null, null, 1, 'ZAR', 2]),
    })
    const tax = lookUp('max', call('mul', outer('cost'), field('rate')), ofStall)

    test.each([
        ['its tax', tax, 2],
        ['it and its tax', call('add', field('cost'), tax), 3],
        ['a sum over the bills', lookUp('sum', outer('cost'), ofStall), 1],
    ])('has its currency, with a total of %s', async (_, formula, times) => {
        const columns = [note, { id: 'x', formula, aggregate: 'sum' }]
        const flat = await run(db, { columns })
        const details = flat.rows.filter(({ kind }) => kind === 'detail')
        expect(details.map(({ cells }) => [cells.x, cells['x@currency']])).toEqual([
            [100 * times, 'USD'],
            [200 * times, 'USD'],
            [300 * times, 'EUR'],
        ])
        const grouped = await run(db, { columns, groups: [{ id: 'g', col: 'note' }] })
        for (const { rows } of [flat, grouped]) {
            const totals = rows.filter(({ kind }) => kind === 'total')
            const shown = totals.map(({ cells }) => [cells['x@currency'], cells.x])
            expect(Object.fromEntries(shown)).toEqual({ USD: 300 * times, EUR: 300 * times })
        }
    })
})

describe('a sum of amounts where one has no currency', () => {
    const sumOf = async (...codes: (string | null)[]) => {
        const db = makeDatabase({
            stalls: [['s1', 'a', 1, 'USD']],
            bills: codes.map((code, i) => [`b${i}`, 's1', null, null, 5, code, 1]),
        })
        const { rows, notices } = await run(db, {
            columns: [note, { id: 'x', formula: billed }],
            noTotal: true,
        })
        const [row] = rows
        return [row?.cells.x, row?.cells['x@currency'] ?? null, notices.length]
    }

    test('is blank beside an amount that has one', async () => {
        expect(await sumOf('USD', null)).toEqual([null, null, 1])
        expect(await sumOf('', null)).toEqual([null, null, 1])
    })

    test('is a figure when all of them have the same', async () => {
        expect(await sumOf('USD', 'USD')).toEqual([10, 'USD', 0])
        expect(await sumOf(null, null)).toEqual([10, null, 0])
    })
})

describe('exists with a condition that its currencies leave open', () => {
    const db = makeDatabase({
        stalls: ['s1', 's2', 's3'].map(id => [id, id, 1, 'USD']),
        bills: [
            ['b1', 's1', null, 'mixed', 10, 'USD', 1],
            ['b2', 's1', null, 'mixed', 10, 'EUR', 1],
            ['b3', 's2', null, 'passes', 10, 'USD', 1],
            ['b4', 's3', null, 'does not pass', -10, 'USD', 1],
            ['b5', null, null, 'no stall', 10, 'USD', 1],
        ],
    })
    const ofSameStall = call('eq', link, { outer: [{ link: 'stall' }] })
    const isPositive = call('gt', lookUp('sum', field('amount'), ofSameStall), { value: 0 })
    const ways = [
        ['two links', [{ link: 'stall' }, { link: 'bills' }]],
        [
            'four links',
            [{ link: 'stall' }, { link: 'bills' }, { link: 'stall' }, { link: 'bills' }],
        ],
    ] as const
    const word = { id: 'word', ...field('word') }
    const wordsOf = async (filter: object) => {
        const spec = { source: 'zoo.bills', columns: [word], filter, noTotal: true }
        const { rows, notices } = await run(db, spec)
        return { words: rows.map(({ cells }) => cells.word), notices }
    }

    test.each(ways)('drops the row on both sides with a notice: %s', async (_, links) => {
        const sides = [
            { op: 'exists', words: ['passes'] },
            { op: 'notExists', words: ['does not pass', 'no stall'] },
        ]
        for (const { op, words } of sides) {
            const found = await wordsOf({ op, link: links, where: isPositive })
            expect(found.words).toEqual(words)
            expect(found.notices).toMatchObject([{ code: 'mixedCurrency', conditions: ['filter'] }])
        }
    })

    test('gives no notice where the condition is known, or another record decides', async () => {
        const [[, links]] = ways
        const isKnown = call('gt', field('rate'), { value: 0 })
        const known = await wordsOf({ op: 'exists', link: links, where: isKnown })
        expect(known).toMatchObject({
            words: ['mixed', 'mixed', 'passes', 'does not pass'],
            notices: [],
        })
        const decided = await wordsOf({
            op: 'exists',
            link: links,
            where: call('or', isKnown, isPositive),
        })
        expect(decided).toEqual(known)
    })
})

describe('the notice of amounts in more currencies', () => {
    const db = makeDatabase({
        stalls: [
            ['s1', 'a', 1, 'USD'],
            ['s2', 'b', 1, 'EUR'],
        ],
        bills: [
            ['b1', 's1', null, null, 10, 'USD', 1],
            ['b2', 's1', null, null, 10, 'EUR', 1],
        ],
    })
    const cost = { id: 'cost', ...field('cost'), aggregate: 'sum' }
    const messageOf = async (spec: Record<string, unknown>) => {
        const { notices } = await run(db, spec)
        return notices.map(({ message }) => message).join()
    }

    test('tells of the blank cells beside the totals that are apart', async () => {
        const message = await messageOf({ columns: [cost, { id: 'x', formula: billed }] })
        expect(message).toContain('totalled apart')
        expect(message).toContain(BLANK_TEXT)
    })

    test('names no total row in a report with no totals', async () => {
        const message = await messageOf({ columns: [cost], noTotal: true })
        expect(message).not.toContain('one row per currency')
        const groups = [{ id: 'g', col: 'note' }]
        const grouped = await messageOf({ columns: [note, cost], noTotal: true, groups })
        expect(grouped).toContain('one row per currency')
    })
})
