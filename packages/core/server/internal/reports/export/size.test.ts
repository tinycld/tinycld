// The largest files on a real server: only its calls have the memory of an installation. Before the file became a stream, a
// call had no memory left after about 7,000 rows. The amounts and the days of the rows are in `testing/bulk.ts`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import {
    type RecordedFile,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import { benchLedger } from '@tinycld/core/server/internal/reports/testing/bulk'
import {
    buildLedgerApp,
    type Ledger,
    type LedgerApp,
    startLedger,
} from '@tinycld/core/server/internal/reports/testing/ledger-server'
import { afterAll, beforeAll, expect, test } from 'vitest'

const LINES = 48_000
const ACCOUNTS = 107
/** The lines of the posted entries. Each account has its row, its opening row and its subtotal. */
const LEDGER_ROWS = 44_308 + 3 * ACCOUNTS + 1
/** The entries with a larger amount than this one: three rows for each of them are nearly the limit of a file. */
const LEAST = 1624
const GROUPS = 16_663
/** The entries with a larger amount than 1767. */
const LARGE_GROUPS = 15_975

const readJson = (name: string) =>
    JSON.parse(readFileSync(join(import.meta.dirname, '../corpus/ledger', `${name}.json`), 'utf8'))
const { spec: ledgerSpec, fixture } = readJson('fixture')

const names = ['zoo.ledger_lines', 'zoo.ledger_accounts', 'zoo.ledger_entries']
const ledgerSources = () =>
    zooSources(
        {
            sources: fixture.sources,
            fixtures: { ledger: { sources: names, collections: [], users: {} } },
        } as unknown as RecordedFile,
        'ledger',
        {}
    )

const field = (...links: string[]) => {
    const last = links.pop()
    return [...links.map(link => ({ link })), { field: last }]
}
const debit = { id: 'debit', path: field('debit'), aggregate: 'sum' }
const lines = (rest: object) => ({ version: 4, source: 'zoo.ledger_lines', ...rest })
const flat = [
    { id: 'date', path: field('date') },
    { id: 'account', path: field('account', 'full_name') },
    debit,
]
const more = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
        id: `more${i}`,
        formula: { op: 'add', args: [{ path: field('debit') }, { value: 1_000_000 + i }] },
        aggregate: 'sum',
        format: 'money',
    }))
const above = (amount: number) => ({
    filter: { op: 'gt', args: [{ path: field('debit') }, { value: amount }] },
})
const byEntry = (columns: object[], amount: number) =>
    lines({
        columns: [{ id: 'entry', path: [{ link: 'entry' }], labelField: 'number' }, ...columns],
        groups: [{ id: 'byEntry', col: 'entry', subtotals: true }],
        ...above(amount),
    })

const SPECS = {
    rows: lines({ columns: flat, sort: [{ col: 'date' }] }),
    wide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }] }),
    groups: byEntry(flat, LEAST),
    largeGroups: byEntry([...flat, ...more(12)], 1767),
    wideGroups: byEntry([...flat, ...more(20)], LEAST),
    ledger: ledgerSpec,
    few: lines({ columns: flat, sort: [{ col: 'date' }], ...above(4150) }),
    fewWide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }], ...above(4150) }),
    fewGroups: byEntry(flat, 4760),
    fewWideGroups: byEntry([...flat, ...more(12)], 4760),
}
const ids = Object.fromEntries(Object.keys(SPECS).map(name => [name, newId()]))

let app: LedgerApp
let ledger: Ledger
beforeAll(async () => {
    app = buildLedgerApp(ledgerSources())
    const reports = Object.entries(SPECS).map(([name, spec]) => ({ id: ids[name] ?? '', spec }))
    ledger = await startLedger(app, benchLedger({ lines: LINES, accounts: ACCOUNTS }), reports)
})
afterAll(async () => {
    await ledger?.stop()
    app?.remove()
})

const exported = (name: string, format: string) =>
    ledger.exported({
        reportId: ids[name],
        format,
        params: name === 'ledger' ? { period: { from: '2024-01-01', to: '2026-12-31' } } : {},
        options: { today: '2025-07-15' },
        hour12: false,
    })

/** The lines of a file below its headings, by their number. */
const linesOf = (text: string) => text.trimEnd().split('\r\n').length - 1

test.each([
    ['rows', LINES + 1],
    ['wide', LINES + 1],
    // A group row, its line and its subtotal
    ['groups', 3 * GROUPS + 1],
    // Their cells take more than the second that a call has with no wait
    ['largeGroups', 3 * LARGE_GROUPS + 1],
    ['ledger', LEDGER_ROWS],
])('the report "%s" has a file with %i rows', async (name, count) => {
    const { status, text } = await exported(name, 'csv')
    expect(status, text.slice(0, 200)).toBe(200)
    expect(linesOf(text)).toBe(count)
    const sheet = await exported(name, 'xlsx')
    expect(sheet.status, sheet.text.slice(0, 200)).toBe(200)
})

test.each(['few', 'fewGroups', 'fewWideGroups'])('the report "%s" has a PDF', async name => {
    const { status, text } = await exported(name, 'pdf')
    expect(status, text.slice(0, 200)).toBe(200)
})

test('what does not fit in a call is refused with words, and not by the end of its memory', async () => {
    const refused = (message: string) => ({ error: { code: 'too_large', message } })
    const groups = await exported('wideGroups', 'csv')
    expect([groups.status, JSON.parse(groups.text)]).toEqual([
        422,
        refused('This report is too large to export. Choose a shorter period.'),
    ])
    const page = await exported('fewWide', 'pdf')
    expect([page.status, JSON.parse(page.text)]).toEqual([
        422,
        refused('This report is too large for a PDF. Choose a shorter period or download CSV.'),
    ])
})
