import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { type RunInput, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed, tableSteps } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import {
    fillZoo,
    type RecordedCollection,
    type RecordedFile,
    type RecordedSource,
    withBlankCellsNamed,
    withRules,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { ledgerLines, writeBulk } from '@tinycld/core/server/internal/reports/testing/bulk'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'
import { afterAll, describe, expect, test } from 'vitest'

// The account ledger: a running balance that starts at the balance of the days before the period. The Go engine gave the
// recorded pages for the same rows.

interface LedgerFixture {
    spec: unknown
    fixture: {
        collections: Record<string, Omit<RecordedCollection, 'rows'> & { rows: object[] }>
        sources: Record<string, RecordedSource>
    }
}

interface LedgerRun {
    name: string
    options: { today: string; limit?: number }
    params: Record<string, unknown>
    pages: { Result: { columns: number; rows: number[]; topics: string[]; page: object } }[]
}

interface LedgerFile {
    writer: { accounts: number; mixed?: boolean }
    columns: unknown[]
    keys: string[][]
    rows: unknown[][]
    runs: LedgerRun[]
}

/** The accounts and the lines of the fixture, by the names that the recording has in place of their ids. */
const IDS = {
    '<j0a>': '4uxexexvytuoeyu',
    '<j0b>': 'cmvogjrkzexkpb2',
    '<j1a>': 'qeenxcsjlrvwk4o',
    '<j1b>': 'vriu4m65euzihz5',
    '<j2a>': '3yfrg3iqhemg5wo',
    '<j2b>': '2xb32klrlx4uo6h',
    '<j2c>': 'dhrbbi43veydhig',
    '<cash>': 'du2i5rjtlbnfbk3',
    '<bank>': 'hjfslwxum3kemwu',
    '<petty>': 'pzlkwufbfjb5gkc',
    '<loan>': 'p3jmbhx2lhfcyq2',
    '<re>': 'uyu7lia4fbk723n',
    '<sales>': '2k67sizm4ftr7gv',
    '<rent>': 'evotb2pqkk4ld3x',
}

function readJson<T>(name: string): T {
    const text = readFileSync(`${import.meta.dirname}/corpus/ledger/${name}.json`, 'utf8')
    return JSON.parse(
        Object.entries(IDS).reduce((all, [from, to]) => all.replaceAll(from, to), text)
    )
}

const { spec, fixture } = readJson<LedgerFixture>('fixture')

/** The fixture in the form of the other recordings. */
function zooFile(): RecordedFile {
    const file: RecordedFile = {
        sources: fixture.sources,
        collections: {},
        fixtures: {
            ledger: {
                sources: Object.keys(fixture.sources),
                collections: Object.keys(fixture.collections),
                users: {},
            },
        },
        visible: {},
        specs: {},
        keys: [],
        records: [],
        rows: [],
        parts: [],
        cases: [],
    }
    for (const [name, { rows, ...collection }] of Object.entries(fixture.collections)) {
        const numbers = rows.map(row => {
            file.keys.push(Object.keys(row))
            return file.records.push([file.keys.length - 1, ...Object.values(row)]) - 1
        })
        file.collections[name] = { ...collection, rows: numbers }
    }
    return file
}

const file = zooFile()
const sources = buildSources(zooSources(file, 'ledger', {}), null)
const loaded = loadSpec(spec, sources.sources)

const unpacked = (keys: string[][], [names, ...values]: unknown[]) =>
    Object.fromEntries((keys[Number(names)] ?? []).map((key, i) => [key, values[i]]))

function wantedPage({ columns, keys, rows }: LedgerFile, { Result }: LedgerRun['pages'][number]) {
    return {
        ...Result,
        columns: columns[Result.columns],
        topics: Result.topics.map(topic => topic.replace('collection/zoo_', 'zoo/')),
        rows: Result.rows.map(n => {
            const row = unpacked(keys, rows[n] ?? [])
            return { ...row, cells: unpacked(keys, row.cells as unknown[]) }
        }),
    }
}

const withoutCursor = ({ page, ...result }: RunResult) => ({
    ...result,
    page: page && { ...page, ...(page.next && { next: '<Cursor>' }) },
})

function openLedger(name: string) {
    const recorded = readJson<LedgerFile>(name)
    const db = new DatabaseSync(':memory:')
    fillZoo(db, file, 'ledger')
    db.exec(`CREATE INDEX lines_account ON zoo_ledger_lines (account, date);
        CREATE INDEX lines_entry ON zoo_ledger_lines (entry);
        CREATE INDEX lines_date ON zoo_ledger_lines (date)`)
    writeBulk(db, ledgerLines(recorded.writer))
    const reading = nodeRead(db)
    const { read, seen } = observed({
        ...reading,
        collections: () => withRules(file, 'ledger', reading.collections()),
    })
    async function run({ params, options }: LedgerRun, cursor?: string) {
        if ('refusal' in loaded) throw new Error(JSON.stringify(loaded.refusal))
        const input: RunInput = {
            spec: loaded.spec,
            params,
            options: { ...options, zone: { name: 'UTC', changes: [] }, cursor },
            reader: { query: {} } as ReportReader,
            reading: read,
            sources,
        }
        return runReport(input)
    }
    return { recorded, db, seen, run }
}

/** The runs of two currencies with totals apart and a balance that is blank. Go told of the totals only. */
const WITH_BOTH = ['all', 'collapsed', 'default', 'pages', 'someOpen', 'viewSort']

describe.each(['n60', 'n200', 'mixed45'])('%s', name => {
    const { recorded, db, seen, run } = openLedger(name)
    afterAll(() => db.close())

    test.each(recorded.runs)('the pages of $name', async one => {
        let cursor: string | undefined
        for (const page of one.pages) {
            const result = await run(one, cursor)
            const wanted = wantedPage(recorded, page)
            const hasBoth = recorded.writer.mixed && WITH_BOTH.includes(one.name)
            expect(withoutCursor(result)).toEqual(hasBoth ? withBlankCellsNamed(wanted) : wanted)
            cursor = result.page?.next
        }
        expect(cursor).toBeUndefined()
    })

    test('no statement reads all the lines, except for the lines of the period', async () => {
        const [one] = recorded.runs.filter(({ name: run }) => run === 'default')
        if (!one) throw new Error('there is no such run')
        seen.length = 0
        await run(one)
        expect(seen.length).toBeLessThanOrEqual(6)
        const steps = seen.flatMap(statement => tableSteps(db, statement, 'zoo_ledger_lines'))
        expect(steps.length).toBeGreaterThan(0)
        expect(steps.filter(step => !/^SEARCH \S+ USING (COVERING )?INDEX /.test(step))).toEqual([])
    })
})
