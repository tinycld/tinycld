// The largest files on a real server: only its calls have the memory of an installation. Before the file became a stream, a
// call had no memory left after about 7,000 rows. The amounts and the days of the rows are in `testing/bulk.ts`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { CALL_MEMORY, codeToFloor } from '@tinycld/core/server/internal/call-memory'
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
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const LINES = 48_000
const ACCOUNTS = 107
/** The lines of the posted entries. Each account has its row, its opening row and its subtotal. */
const LEDGER_ROWS = 44_308 + 3 * ACCOUNTS + 1
/** The entries with a larger amount than this one: three rows for each of them are nearly the limit of a file. */
const LEAST = 1624
const GROUPS = 16_663
/** The entries with a larger amount than 2700: with 15 columns, nearly the most memory that the groups may take. */
const LARGE_GROUPS = 11_487

/** What an entry can have as its memo. The last two are much longer in an Excel file than in the row. */
const TEXTS = {
    html: '<p class="m">Dear sir, &amp; so</p> '.repeat(120),
    words: 'word '.repeat(2000),
    ands: '&'.repeat(5000),
    controls: '\u0001'.repeat(5000),
}
/** The entries with each of the texts, one after the other. */
const ENTRIES_OF_TEXT = 200
const ENTRIES_WITH_TEXT = ENTRIES_OF_TEXT * Object.keys(TEXTS).length
/** 110 later entries have the words too. Each one has a line in the first account, which then has 1.1 MB of texts. */
const isOfFirstAccount = (entry: number) =>
    entry % ACCOUNTS === 0 && entry > ENTRIES_WITH_TEXT && entry <= 117 * ACCOUNTS
/** The number of the entry with a text that is too long for a file. Its amount is less than `LEAST`. */
const HUGE = 'huge'
const HUGE_ENTRY = 5000

function* entries() {
    const texts = Object.entries(TEXTS)
    for (let i = 0; i < LINES / 2; i++) {
        const id = `bent${String(i).padStart(11, '0')}`
        if (i === HUGE_ENTRY) {
            yield { id, number: HUGE, memo: 'word '.repeat(150_000) }
            continue
        }
        const [name, text] = texts[Math.floor(i / ENTRIES_OF_TEXT)] ?? []
        yield name && text
            ? { id, number: `${name}-${i}`, memo: `${i} ${text}` }
            : { id, number: `E${i}`, memo: isOfFirstAccount(i) ? TEXTS.words : '' }
    }
}

const readJson = (name: string) =>
    JSON.parse(readFileSync(join(import.meta.dirname, '../corpus/ledger', `${name}.json`), 'utf8'))
const { spec: ledgerSpec, fixture } = readJson('fixture')

const names = ['zoo.ledger_lines', 'zoo.ledger_accounts', 'zoo.ledger_entries']
const linesLink = {
    ...{ key: 'lines', label: 'Lines', target: 'zoo.ledger_lines' },
    ...{ cardinality: 'toMany', backField: 'entry' },
}
const ledgerSources = () =>
    zooSources(
        {
            sources: {
                ...fixture.sources,
                'zoo.ledger_entries': {
                    ...fixture.sources['zoo.ledger_entries'],
                    links: [linesLink],
                },
            },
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

const memo = { id: 'memo', path: field('entry', 'memo') }
const nested = (...path: string[]) => [{ link: 'lines', mode: 'nest' }, ...field(...path)]
const whereNumber = (op: string, text: string, ...links: string[]) => ({
    filter: { op, args: [{ path: field(...links, 'number') }, { value: text }] },
})
/** The lines with words that have a larger amount than this one. */
const wordLines = (amount: number) => {
    const tests = [whereNumber('startsWith', 'words', 'entry'), above(amount)]
    const filter = { op: 'and', args: tests.map(test => test.filter) }
    return lines({ columns: [flat[0], memo, debit], filter })
}

const SPECS = {
    ...Object.fromEntries(
        Object.keys(TEXTS).map(name => [
            name,
            lines({
                columns: [flat[0], memo, debit],
                sort: [{ col: 'date' }],
                ...whereNumber('startsWith', name, 'entry'),
            }),
        ])
    ),
    textGroups: byEntry([memo, debit], LEAST),
    byText: lines({
        columns: [memo, debit],
        groups: [{ id: 'byMemo', col: 'memo' }],
        ...whereNumber('contains', '-', 'entry'),
    }),
    textParents: {
        ...{ version: 4, source: 'zoo.ledger_entries', noTotal: true },
        columns: [
            { id: 'number', path: field('number') },
            { id: 'memo', path: field('memo') },
            { id: 'line', path: nested('debit') },
        ],
        ...whereNumber('contains', '-'),
    },
    textChildren: {
        ...{ version: 4, source: 'zoo.ledger_entries', noTotal: true },
        columns: [
            { id: 'number', path: field('number') },
            { id: 'memo', path: nested('entry', 'memo') },
        ],
        ...whereNumber('contains', '-'),
    },
    huge: lines({ columns: [memo, debit], ...whereNumber('eq', HUGE, 'entry') }),
    // 102 lines with 10 KB, 98 % of the limit of a PDF, and some lines more: above it
    pdfBelow: wordLines(3100),
    pdfAbove: wordLines(3000),
    // The first account has more than 1 MiB of texts under it
    accountTexts: {
        ...{ version: 4, source: 'zoo.ledger_accounts', noTotal: true },
        columns: [
            { id: 'name', path: field('full_name') },
            { id: 'memo', path: nested('entry', 'memo') },
        ],
    },
    rows: lines({ columns: flat, sort: [{ col: 'date' }] }),
    wide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }] }),
    groups: byEntry(flat, LEAST),
    largeGroups: byEntry([...flat, ...more(12)], 2700),
    wideGroups: byEntry([...flat, ...more(20)], LEAST),
    ledger: ledgerSpec,
    few: lines({ columns: flat, sort: [{ col: 'date' }], ...above(4150) }),
    fewWide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }], ...above(4150) }),
    fewGroups: byEntry(flat, 4760),
    // As `pdfBelow` and `pdfAbove`, and the plan of 15 columns with groups takes the most memory beside them
    fewWideGroups: byEntry([...flat, ...more(12)], 4700),
    moreWideGroups: byEntry([...flat, ...more(12)], 4690),
}
const ids = Object.fromEntries(Object.keys(SPECS).map(name => [name, newId()]))

let app: LedgerApp
let ledger: Ledger
beforeAll(async () => {
    // Else a test goes red when the code of core grows, and on Linux before a Mac (`docs/v1/call-memory.md`)
    const atFloor = await codeToFloor()
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
    app = buildLedgerApp(ledgerSources(), atFloor)
    const reports = Object.entries(SPECS).map(([name, spec]) => ({ id: ids[name] ?? '', spec }))
    const rows = { ...benchLedger({ lines: LINES, accounts: ACCOUNTS }), entries: entries() }
    ledger = await startLedger(app, rows, reports)
})
afterAll(async () => {
    await ledger?.stop()
    app?.remove()
    vi.unstubAllEnvs()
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

/** The number of rows on the sheet below its headings, which stay on the screen. */
function rowsOf(text: string) {
    const heading = Number(/<pane ySplit="(\d+)"/.exec(text)?.[1])
    return [...text.matchAll(/<row r="(\d+)"/g)].filter(([, row]) => Number(row) > heading).length
}

/** The file, or the text of the refusal. For a broken answer and for another status, the log says why. */
async function answerOf(name: string, format: string) {
    const answer = await exported(name, format).catch(error => ({ status: 0, text: `${error}` }))
    const { status, text } = answer
    expect([200, 422], `${text.slice(0, 200)}\n${ledger.logEnd()}`).toContain(status)
    return answer
}

// One test for each file: the largest ones take 10 s and more in the CI
describe.each([
    ['csv', linesOf],
    ['xlsx', rowsOf],
] as const)('the %s file', (format, countIn) => {
    test.each([
        ['rows', LINES + 1],
        ['wide', LINES + 1],
        // A group row, its line and its subtotal
        ['groups', 3 * GROUPS + 1],
        // Their cells take more than the second that a call has with no wait
        ['largeGroups', 3 * LARGE_GROUPS + 1],
        ['ledger', LEDGER_ROWS],
        // Each long text fills a call when many of its rows are in memory at one time
        ...Object.keys(TEXTS).map(name => [name, 2 * ENTRIES_OF_TEXT + 1] as const),
        ['textGroups', 3 * GROUPS + 1],
        ['textParents', 3 * ENTRIES_WITH_TEXT],
        ['textChildren', 3 * ENTRIES_WITH_TEXT],
    ] as const)('of the report "%s" has %i rows', async (name, count) => {
        const { status, text } = await answerOf(name, format)
        expect([status, countIn(text)], text.slice(0, 200)).toEqual([200, count])
    })
})

test.each([
    ['byText', 'csv'],
    ['byText', 'xlsx'],
    ['byText', 'pdf'],
    ['words', 'pdf'],
    ['controls', 'pdf'],
    ['pdfAbove', 'pdf'],
    ['moreWideGroups', 'pdf'],
    ['accountTexts', 'csv'],
    ['accountTexts', 'xlsx'],
    ['huge', 'csv'],
    ['huge', 'xlsx'],
])('the report "%s" is too large for %s', async (name, format) => {
    const { status, text } = await answerOf(name, format)
    expect([status, JSON.parse(text).error.code]).toEqual([422, 'too_large'])
})

test.each([
    'few',
    'fewGroups',
    'fewWideGroups',
    'pdfBelow',
])('the report "%s" has a PDF', async name => {
    const { status, text } = await answerOf(name, 'pdf')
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
