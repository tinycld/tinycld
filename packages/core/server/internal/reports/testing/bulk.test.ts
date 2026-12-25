import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import {
    type BulkRows,
    benchLedger,
    feedings,
    ledgerLines,
    writeBulk,
} from '@tinycld/core/server/internal/reports/testing/bulk'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const TABLES = `
CREATE TABLE zoo_ledger_accounts (
    id TEXT PRIMARY KEY, number TEXT, full_name TEXT, type TEXT, detail_type TEXT, inactive INTEGER
) STRICT;
CREATE TABLE zoo_ledger_entries (id TEXT PRIMARY KEY, number TEXT, memo TEXT) STRICT;
CREATE TABLE zoo_ledger_lines (
    id TEXT PRIMARY KEY, entry TEXT, account TEXT, date TEXT, debit INTEGER, credit INTEGER,
    currency TEXT, position INTEGER, posted INTEGER
) STRICT;
CREATE TABLE zoo_feedings (
    id TEXT PRIMARY KEY, animal TEXT, cost INTEGER, currency TEXT, grams INTEGER, fed INTEGER,
    note TEXT, due TEXT
) STRICT;
`

let db: DatabaseSync

beforeEach(() => {
    db = new DatabaseSync(':memory:')
    db.exec(TABLES)
})

afterEach(() => db.close())

const COUNTS = `SELECT (SELECT count(*) FROM zoo_ledger_accounts) AS accounts,
    (SELECT count(*) FROM zoo_ledger_entries) AS entries, count(*) AS lines, sum(debit) AS debit,
    sum(credit) AS credit FROM zoo_ledger_lines`

const countsOf = () => ({ ...db.prepare(COUNTS).get() })

const lineOf = (id: string) => ({
    ...db.prepare('SELECT * FROM zoo_ledger_lines WHERE id = ?').get(id),
})

// The numbers and the rows come from the databases that the Go writer made
describe('benchLedger gives the rows of `withBenchLedger`', () => {
    test('with the accounts of the writer', () => {
        writeBulk(db, benchLedger({ lines: 48_000 }))
        expect(countsOf()).toEqual({
            accounts: 271,
            entries: 24_000,
            lines: 48_000,
            debit: 62_306_000,
            credit: 62_306_000,
        })
        expect(lineOf('blin00000000000')).toEqual({
            id: 'blin00000000000',
            entry: 'bent00000000000',
            account: 'bacc00000000000',
            date: '2024-01-01',
            debit: 100,
            credit: 0,
            currency: 'USD',
            position: 1,
            posted: 1,
        })
        expect(lineOf('blin00000047999')).toEqual({
            id: 'blin00000047999',
            entry: 'bent00000023999',
            account: 'bacc00000000056',
            date: '2026-08-06',
            debit: 0,
            credit: 3063,
            currency: 'USD',
            position: 2,
            posted: 1,
        })
    })

    test('with a given number of accounts', () => {
        writeBulk(db, benchLedger({ lines: 50_000, accounts: 107 }))
        expect(countsOf()).toEqual({
            accounts: 108,
            entries: 25_000,
            lines: 50_000,
            debit: 64_987_500,
            credit: 64_987_500,
        })
        expect(lineOf('blin00000049999')).toMatchObject({
            account: 'bacc00000000051',
            date: '2024-04-02',
            credit: 5063,
        })
        const ends = `SELECT * FROM zoo_ledger_accounts
            WHERE id IN ('bacc00000000000', 'bacc00000000107') ORDER BY id`
        expect(db.prepare(ends).all()).toEqual([
            {
                id: 'bacc00000000000',
                number: '1000',
                full_name: 'Account 000',
                type: 'asset',
                detail_type: 'bank',
                inactive: 0,
            },
            {
                id: 'bacc00000000107',
                number: '3900',
                full_name: 'Retained earnings',
                type: 'equity',
                detail_type: 'retained_earnings',
                inactive: 0,
            },
        ])
    })
})

interface Recorded {
    /** The names of the cells of a row. Its first cell is the place of the list here. */
    keys: string[][]
    rows: unknown[][]
}

/** The ledger lines that the reports of the Go engine show, by id. They have only posted lines. */
function recordedLines(name: string) {
    const file = join(import.meta.dirname, '../corpus/ledger', `${name}.json`)
    const { keys, rows }: Recorded = JSON.parse(readFileSync(file, 'utf8'))
    const lines = new Map<string, unknown>()
    for (const [, id, kind, , date, , cells] of rows) {
        if (kind !== 'detail' || !String(id).startsWith('d:line') || !Array.isArray(cells)) continue
        const [list, ...values] = cells
        const cell = Object.fromEntries((keys[list] ?? []).map((key, i) => [key, values[i]]))
        lines.set(String(id).slice(2), {
            account: cell.account,
            full_name: cell['account@label'],
            number: cell.number,
            date,
            debit: cell.debit,
            credit: cell.credit,
            currency: cell['debit@currency'],
        })
    }
    return lines
}

const POSTED = `SELECT l.id, l.account, a.full_name, e.number, l.date, l.debit, l.credit, l.currency
    FROM zoo_ledger_lines l JOIN zoo_ledger_accounts a ON a.id = l.account
    JOIN zoo_ledger_entries e ON e.id = l.entry WHERE l.posted = 1`

const postedLines = () =>
    new Map(
        db
            .prepare(POSTED)
            .all()
            .map(({ id, ...line }) => [String(id), line])
    )

describe('ledgerLines gives the rows of `withLedgerLines`', () => {
    test.each([
        ['n60', { accounts: 60 }],
        ['n200', { accounts: 200 }],
        ['mixed45', { accounts: 45, mixed: true }],
    ])('each posted line is in the recorded reports of %s, and no other line', (name, options) => {
        writeBulk(db, ledgerLines(options))
        expect(postedLines()).toEqual(recordedLines(name))
    })

    test('the accounts and the lines that no report shows', () => {
        writeBulk(db, ledgerLines({ accounts: 60 }))
        // Two entries for each account, and a third line in a quarter of them
        expect(countsOf()).toMatchObject({ accounts: 60, entries: 120, lines: 270 })
        const some = `SELECT number, type, detail_type, inactive FROM zoo_ledger_accounts
            ORDER BY id LIMIT 4`
        expect(db.prepare(some).all()).toEqual([
            { number: '', type: 'asset', detail_type: '', inactive: 0 },
            { number: '6001', type: 'liability', detail_type: '', inactive: 0 },
            { number: '6002', type: 'equity', detail_type: 'retained_earnings', inactive: 0 },
            { number: '6003', type: 'income', detail_type: '', inactive: 1 },
        ])
        expect(lineOf('line00000000012')).toMatchObject({ posted: 0 })
    })
})

test('feedings gives the rows of `bulkFeedings`', () => {
    writeBulk(db, feedings(8000))
    const counts =
        'SELECT count(*) AS n, sum(cost) AS cost, min(note) AS a, max(note) AS z FROM zoo_feedings'
    expect(db.prepare(counts).get()).toEqual({ n: 8000, cost: 8000, a: 'n00001', z: 'n08000' })
    expect(db.prepare("SELECT * FROM zoo_feedings WHERE note = 'n00001'").get()).toEqual({
        id: 'bulk00000000001',
        animal: 'wtffz7dgsywxewi',
        cost: 1,
        currency: 'USD',
        grams: 1,
        fed: Date.UTC(2026, 3, 1),
        note: 'n00001',
        due: '2026-04-01',
    })
})

test('a write that fails leaves no row', () => {
    const rows: BulkRows = {
        entries: [
            { id: 'one', number: 'E1', memo: '' },
            { id: 'one', number: 'E2', memo: '' },
        ],
    }
    expect(() => writeBulk(db, rows)).toThrow('UNIQUE')
    expect(countsOf()).toMatchObject({ entries: 0 })
    writeBulk(db, benchLedger({ lines: 2 }))
    expect(countsOf()).toMatchObject({ entries: 1, lines: 2 })
})
