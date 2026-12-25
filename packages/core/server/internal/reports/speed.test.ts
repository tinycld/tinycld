// The speed of a run through its route. The times count only on a quiet machine with a release build of the server, so an
// ordinary run holds the list of the cases and that each one runs, and `node scripts/reports-speed.mjs` measures.
import { appendFileSync, readFileSync } from 'node:fs'
import { loadavg } from 'node:os'
import { join } from 'node:path'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    type RecordedFile,
    type RecordedSource,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import {
    type BulkRows,
    benchLedger,
    ledgerLines,
} from '@tinycld/core/server/internal/reports/testing/bulk'
import {
    buildLedgerApp,
    type Ledger,
    type LedgerApp,
    startLedger,
} from '@tinycld/core/server/internal/reports/testing/ledger-server'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

const isMeasured = process.env.REPORTS_SCALE === '1'
/** Each measured case adds one line of JSON to this file. */
const TIMES = process.env.REPORTS_TIMES

interface Definition {
    spec: unknown
    params: Record<string, unknown>
    options: object
}

const readJson = (name: string) =>
    JSON.parse(readFileSync(join(import.meta.dirname, 'corpus/ledger', `${name}.json`), 'utf8'))

const { spec: ledgerSpec, fixture } = readJson('fixture')
const { runs } = readJson('layout300') as { runs: (Definition & { name: string })[] }

function layout(name: string): Definition {
    const found = runs.find(run => run.name === name)
    if (!found) throw new Error(`there is no layout ${name}`)
    const { spec, params, options } = found
    return { spec, params, options }
}

const screen = (params: object, today = '2025-07-15'): Definition => ({
    spec: ledgerSpec,
    params: { ...params },
    options: { today },
})
const between = (from: string, to: string) => ({ period: { from, to } })

const DEFINITIONS = {
    trialBalance: layout('trialBalance'),
    balanceSheet: layout('balanceSheet'),
    ledger: screen(between('2025-03-01', '2025-08-31')),
    year: screen(between('2025-01-01', '2025-12-31')),
    month: screen({ ...between('2025-03-01', '2025-03-31'), accounts: ['bacc00000000054'] }),
}

type Name = keyof typeof DEFINITIONS
type Size = `${number} lines` | `${number} accounts`
/** `limit` is in milliseconds. A case with none has a time of the Go engine beside it. */
type Case = readonly [definition: Name, size: Size, limit: number | null]

const CASES: readonly Case[] = [
    ['trialBalance', '300 lines', 50],
    ['trialBalance', '3000 lines', 70],
    ['trialBalance', '30000 lines', 400],
    ['balanceSheet', '300 lines', 300],
    ['balanceSheet', '3000 lines', 350],
    ['balanceSheet', '30000 lines', 1000],
    ['ledger', '60 accounts', null],
    ['ledger', '200 accounts', null],
    ['year', '50000 lines', 2000],
    ['month', '50000 lines', 1000],
    ['year', '500000 lines', 2000],
    ['month', '500000 lines', 1000],
]

/** Ten times the lines takes at most this many times as long. */
const MOST_GROWTH = 15
const GROWTH = ['year', 'month'] as const

/** The definitions that need a part of the engine that is not there. */
const NOT_BUILT: readonly Name[] = ['balanceSheet']

const nameOf = ([definition, size]: Case) => `${definition}, ${size}`

function rowsOf(size: Size): BulkRows {
    const count = Number.parseInt(size, 10)
    if (size.endsWith('accounts')) return ledgerLines({ accounts: count })
    // The large ledgers of the baseline have 107 accounts
    return benchLedger({ lines: count, ...(count >= 50_000 && { accounts: 107 }) })
}

function median(times: readonly number[]): number {
    const sorted = [...times].sort((a, b) => a - b)
    return sorted[Math.floor(sorted.length / 2)] ?? Number.NaN
}

const LEDGER_SOURCES = ['zoo.ledger_lines', 'zoo.ledger_accounts', 'zoo.ledger_entries']

function ledgerSources() {
    const { sources }: { sources: Record<string, RecordedSource> } = fixture
    const file = {
        sources,
        fixtures: { ledger: { sources: LEDGER_SOURCES, collections: [], users: {} } },
    }
    return zooSources(file as unknown as RecordedFile, 'ledger', {})
}

test('these are the cases and their limits', () => {
    const bars = CASES.map(one => `${nameOf(one)}: ${one[2] ?? 'no limit'}`)
    expect([...bars, `most growth: ${MOST_GROWTH}`]).toEqual([
        'trialBalance, 300 lines: 50',
        'trialBalance, 3000 lines: 70',
        'trialBalance, 30000 lines: 400',
        'balanceSheet, 300 lines: 300',
        'balanceSheet, 3000 lines: 350',
        'balanceSheet, 30000 lines: 1000',
        'ledger, 60 accounts: no limit',
        'ledger, 200 accounts: no limit',
        'year, 50000 lines: 2000',
        'month, 50000 lines: 1000',
        'year, 500000 lines: 2000',
        'month, 500000 lines: 1000',
        'most growth: 15',
    ])
})

test.each(Object.entries(DEFINITIONS))('the definition %s is valid', (_name, { spec }) => {
    const loaded = loadSpec(spec, buildSources(ledgerSources(), null).sources)
    expect('refusal' in loaded ? loaded.refusal : null).toBeNull()
})

describe('on a server', () => {
    let app: LedgerApp
    beforeAll(() => {
        app = buildLedgerApp(ledgerSources())
    })
    afterAll(() => app?.remove())

    // Without this, a change could break the measurement, and nobody would see it before the next quiet window
    test('each definition runs on a small ledger', async () => {
        // With 107 accounts, the account of `month` is there and has a line in that month
        const ledger = await startLedger(app, benchLedger({ lines: 3000, accounts: 107 }))
        try {
            for (const [name, body] of Object.entries(DEFINITIONS)) {
                const { status, text } = await ledger.run(body)
                const isBuilt = !NOT_BUILT.some(other => other === name)
                expect(status, `${name}: ${text.slice(0, 300)}`).toBe(isBuilt ? 200 : 501)
                // A run with no row would be fast and prove nothing
                if (isBuilt) expect(JSON.parse(text).rows.length, name).toBeGreaterThan(1)
            }
        } finally {
            await ledger.stop()
        }
    })

    describe.runIf(isMeasured)('the times', () => {
        const medians = new Map<string, number>()
        const sizes = [...new Set(CASES.map(([, size]) => size))]

        describe.each(sizes)('%s', size => {
            let ledger: Ledger
            // The largest ledger has 500,000 lines to write
            beforeAll(async () => {
                ledger = await startLedger(app, rowsOf(size))
            }, 300_000)
            afterAll(() => ledger?.stop())

            const cases = CASES.filter(([, other]) => other === size)
            test.each(cases.map(one => [one[0], one] as const))(
                '%s',
                async (name, one) => {
                    const limit = one[2]
                    const times: number[] = []
                    const load = loadavg()[0]
                    // The first run warms the caches up, and it does not count
                    for (let i = 0; i < 6; i++) {
                        const { status, text, ms } = await ledger.run(DEFINITIONS[name])
                        expect(status, text.slice(0, 300)).toBe(200)
                        if (i > 0) times.push(Math.round(ms * 10) / 10)
                    }
                    const found = median(times)
                    medians.set(nameOf(one), found)
                    const line = { case: nameOf(one), limit, median: found, times, load }
                    if (TIMES) appendFileSync(TIMES, `${JSON.stringify(line)}\n`)
                    if (limit !== null) expect(found).toBeLessThanOrEqual(limit)
                },
                60_000
            )
        })

        test.each(GROWTH)('%s grows no faster than the lines', name => {
            const small = medians.get(`${name}, 50000 lines`) ?? 0
            const large = medians.get(`${name}, 500000 lines`) ?? Number.POSITIVE_INFINITY
            expect(large).toBeLessThanOrEqual(MOST_GROWTH * small)
        })
    })
})
