// The largest files on a real server: only its calls have the memory of an installation. Before the file became a stream, a
// call had no memory left after about 7,000 rows. The amounts and the days of the rows are in `testing/bulk.ts`.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { newId } from '@ferrobase/client'
import { CALL_MEMORY } from '@tinycld/core/server/internal/call-memory'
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
import { pdfPages } from '@tinycld/core/server/internal/reports/testing/pdf-pages'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'

const LINES = 48_000
const ACCOUNTS = 107
/** The lines of the posted entries of 2024. Each account has its row, its opening row and its subtotal. */
const LEDGER_ROWS = 14_770 + 3 * ACCOUNTS + 1
/** The entries with a larger amount than this one: with subtotals too, their rows are nearly the limit of a file. */
const LEAST = 1624
const GROUPS = 16_663
/** The entries with a larger amount than 4430: with 12 texts, nearly the most memory that the groups may take. */
const LARGE_GROUPS = 3200
/** The entries with a larger amount than 3030, and the total. */
const PDF_ROWS = 9900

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
/** They fill the memory of the groups with fewer cells than amounts do. */
const labels = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
        id: `label${i}`,
        formula: { value: `${i} `.repeat(20).trim() },
        aggregate: 'max',
    }))
const above = (amount: number) => ({
    filter: { op: 'gt', args: [{ path: field('debit') }, { value: amount }] },
})
const byEntry = (columns: object[], amount: number, open = false) =>
    lines({
        columns: [{ id: 'entry', path: [{ link: 'entry' }], labelField: 'number' }, ...columns],
        groups: [{ id: 'byEntry', col: 'entry', subtotals: true, open }],
        ...above(amount),
    })
/** A PDF shows the lines of the open groups only. The other files show them all. */
const openByEntry = (columns: object[], amount: number) => byEntry(columns, amount, true)

const memo = { id: 'memo', path: field('entry', 'memo') }
const nested = (...path: string[]) => [{ link: 'lines', mode: 'nest' }, ...field(...path)]
const whereNumber = (op: string, text: string, ...links: string[]) => ({
    filter: { op, args: [{ path: field(...links, 'number') }, { value: text }] },
})
/** Both lines of the entries with words that have a larger amount than this one. */
const wordLines = (amount: number) => {
    const either = { op: 'add', args: [{ path: field('debit') }, { path: field('credit') }] }
    const isAbove = { op: 'gt', args: [either, { value: amount }] }
    const isWords = whereNumber('startsWith', 'words', 'entry').filter
    return lines({
        columns: [flat[0], memo, debit],
        filter: { op: 'and', args: [isWords, isAbove] },
    })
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
    textGroups: { ...byEntry([memo, debit], 0), ...whereNumber('contains', '-', 'entry') },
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
        // The two texts that are the longest in an Excel file: `ands` and `controls`
        ...whereNumber('contains', 'n'),
    },
    huge: lines({ columns: [memo, debit], ...whereNumber('eq', HUGE, 'entry') }),
    // 204 lines with 10 KB, 98 % of the limit of a PDF, and some lines more: above it
    pdfBelow: wordLines(3110),
    pdfAbove: wordLines(2980),
    // 9,900 rows with the total, and 10,000 is the most. They have 49,500 cells, and 50,000 is the most
    pdfMost: lines({ columns: [...flat, ...more(2)], sort: [{ col: 'date' }], ...above(3030) }),
    // As many cells, and a text in each row: the most memory of the converter
    pdfMostText: lines({
        columns: [
            flat[0],
            { id: 'text', label: 'Text', formula: { value: 'a '.repeat(20).trim() } },
            debit,
            ...more(2),
        ],
        sort: [{ col: 'date' }],
        ...above(3030),
    }),
    // The first account has more than 1 MiB of texts under it
    accountTexts: {
        ...{ version: 4, source: 'zoo.ledger_accounts', noTotal: true },
        columns: [
            { id: 'name', path: field('full_name') },
            { id: 'memo', path: nested('entry', 'memo') },
        ],
    },
    rows: lines({ columns: flat, sort: [{ col: 'date' }] }),
    // `rows` proves that a row leaves the memory. This one proves it for the cells: all of these do not fit in a call
    wide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }], ...above(3030) }),
    groups: { ...byEntry([debit], LEAST), groups: [{ id: 'byEntry', col: 'entry' }] },
    largeGroups: byEntry([...flat, ...labels(12)], 4430),
    tooManyGroups: byEntry([...flat, ...labels(12)], 4300),
    ledger: ledgerSpec,
    few: lines({ columns: flat, sort: [{ col: 'date' }], ...above(4150) }),
    fewWide: lines({ columns: [...flat, ...more(12)], sort: [{ col: 'date' }], ...above(4800) }),
    fewGroups: byEntry(flat, 4760),
    // Below and above the limit of the cells, with each group open, and then closed groups with many columns. On a Mac the
    // converter has no limit, so only the CI proves that it makes them in its memory
    fewWideGroups: openByEntry([...flat, ...more(12)], 4898),
    moreWideGroups: openByEntry([...flat, ...more(12)], 4880),
    widestGroups: byEntry([...flat, ...more(33)], 4850),
}
const ids = Object.fromEntries(Object.keys(SPECS).map(name => [name, newId()]))

let app: LedgerApp
let ledger: Ledger
beforeAll(async () => {
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_CALL_MEMORY_MB', String(CALL_MEMORY))
    vi.stubEnv('FERROBASE_SERVER_CODE_SHARED_IDLE_RUNTIMES', '0')
    app = buildLedgerApp(ledgerSources())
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
        params: name === 'ledger' ? { period: { from: '2024-01-01', to: '2024-12-31' } } : {},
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

const FLAT = [
    ['rows', LINES + 1],
    ['wide', PDF_ROWS],
    // Each long text fills a call when many of its rows are in memory at one time
    ...Object.keys(TEXTS).map(name => [name, 2 * ENTRIES_OF_TEXT + 1] as const),
    ['textParents', 3 * ENTRIES_WITH_TEXT],
    ['textChildren', 3 * 2 * ENTRIES_OF_TEXT],
] as const
// The engine takes the same memory for both formats, and the Excel writer takes more than the CSV one. The long turns of
// the groups come before the writer. So only the Excel file has these cases
const GROUPED = [
    // A group row and its line. `file.test.ts` proves that so many groups take more than one turn
    ['groups', 2 * GROUPS + 1],
    ['largeGroups', 3 * LARGE_GROUPS + 1],
    ['ledger', LEDGER_ROWS],
    // An entry has two lines
    ['textGroups', 4 * ENTRIES_WITH_TEXT + 1],
] as const

// One test for each file: the largest ones take some seconds in the CI
describe.each([
    ['csv', linesOf, FLAT],
    ['xlsx', rowsOf, [...FLAT, ...GROUPED]],
] as const)('the %s file', (format, countIn, cases) => {
    test.each(cases)('of the report "%s" has %i rows', async (name, count) => {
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
    'widestGroups',
    'pdfBelow',
    'pdfMost',
    'pdfMostText',
])('the report "%s" has a PDF', async name => {
    const { status, text } = await answerOf(name, 'pdf')
    expect(status, text.slice(0, 200)).toBe(200)
})

describe('the pages of a PDF', () => {
    const pagesOf = async (name: string) => {
        const { status, bytes, text } = await exported(name, 'pdf')
        expect(status, text.slice(0, 200)).toBe(200)
        return pdfPages(bytes)
    }
    const headLine = (page: { lines: readonly string[] }, text: string) =>
        page.lines.findIndex(line => line.startsWith(text))

    // A page of another size means that the converter has another unit for its lengths: see `styleSheet` in `pdf.ts`
    test('are Letter, and each has the head of the table with its line, and its number', async () => {
        const pages = await pagesOf('fewGroups')
        expect(pages.length).toBeGreaterThan(3)
        for (const [i, page] of pages.entries()) {
            expect(page.size).toEqual([612, 792])
            const head = headLine(page, 'Entry Date')
            if (i > 0) expect(head).toBe(0)
            expect(page.lines[head]).toMatch(/Debit$/)
            expect(page.colors).toContain('#0d9488')
            expect(page.lines.at(-1)).toMatch(new RegExp(`Page ${i + 1} of ${pages.length}$`))
        }
        expect(pages[0]?.lines[0]).toBe('Lines')
        expect(pages.at(-1)?.lines.at(-2)).toMatch(/^Total /)
    })

    test('of a wide report are landscape, and each set of columns starts on a page of its own', async () => {
        const pages = await pagesOf('fewWide')
        expect(new Set(pages.map(({ size }) => size.join(' x ')))).toEqual(new Set(['792 x 612']))
        const heads = pages.map(({ lines }) => lines.find(line => line.startsWith('Date ')) ?? '')
        const sets = [...new Set(heads)]
        expect(sets).toHaveLength(2)
        // The two sets have the same rows, so they have the same number of pages
        expect(heads).toEqual([
            ...heads.slice(0, pages.length / 2).fill(sets[0] ?? ''),
            ...heads.slice(pages.length / 2).fill(sets[1] ?? ''),
        ])
    })
})

test('what does not fit in a call is refused with words, and not by the end of its memory', async () => {
    const refused = (message: string) => ({ error: { code: 'too_large', message } })
    const groups = await exported('tooManyGroups', 'csv')
    expect([groups.status, JSON.parse(groups.text)]).toEqual([
        422,
        refused('This report is too large to export. Choose a shorter period.'),
    ])
    const page = await exported('tooManyGroups', 'pdf')
    expect([page.status, JSON.parse(page.text)]).toEqual([
        422,
        refused('This report is too large for a PDF. Choose a shorter period or download CSV.'),
    ])
})
