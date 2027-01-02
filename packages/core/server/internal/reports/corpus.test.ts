import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import { type RunInput, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { Statement } from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import { observed, textProblems } from '@tinycld/core/server/internal/reports/engine/testing/shape'
import {
    toldBy,
    wholeFile,
    wholeRun,
} from '@tinycld/core/server/internal/reports/engine/testing/whole-file'
import {
    fillZoo,
    type HookAnswers,
    type RecordedCase,
    type RecordedFile,
    recordedResult,
    tablesOfView,
    visibleTo,
    withBlankCellsNamed,
    withRules,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ParamDef } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { DrillTarget, ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'
import { afterAll, describe, expect, test } from 'vitest'

// The recorded runs of the Go engine give the same results here. `docs/v1/reports-baseline.md` tells how they were made.

const AREAS = ['flat', 'groups', 'formulas', 'pivot', 'nest', 'layout', 'drill'] as const

/** What the engine gives in another way than the Go engine did, with the reason. The report of Task 7 has the list. */
const CHANGED: Record<string, (recorded: Answer) => Answer> = {
    // Go gave no topics for the statements of the header lines, so an open report kept the old name of a picked option
    TestAReadNamesTheWatchOfASourceWhoseHookRan: withTopics('zoo/animals', 'zoo/vault'),
    TestARunNamesTheCollectionsItReadRowsFrom: withTopics('zoo/animals'),
    TestClosedToScopes: withTopics('zoo/animals', 'zoo/vault'),
    'TestClosedToScopes #2': withTopics('zoo/animals', 'zoo/vault'),
    // Go closed also the group with no region when the run closes another one: it was open, and had no rows under it
    TestCollapseAndExpandTogetherOnTwoLevels: withRowAfter('g:[null]', {
        id: 'g:[null,"Kit"]',
        kind: 'group',
        depth: 1,
        level: 2,
        section: 'g:[null]',
        groupKey: [null, 'Kit'],
        label: 'Kit',
        canExpand: true,
        cells: { region: null, name: 'Kit', weight: 4 },
    }),
    // Go gave the day of an instant in UTC. For the reader in Chicago it is 2026-10-31, one second before midnight
    'TestDatePartsAndDayBucketsKeepTheUTCDay #2': withText('2026-11-01', '2026-10-31'),
    // No row of the collection `zoo/treats` can have this kind, so we do not read it. Its rule reads `zoo/animals`
    'TestASelectInAListOnOtherSourcesKeepsItsResult/a_select_of_a_union_source': withoutTopics(
        'zoo/animals',
        'zoo/treats'
    ),
    // JavaScript cannot hold the amount 9007199254740993
    TestRunTotalsMoneyExactly: tooLarge,
    // Nor the figure -9007199254744491
    'TestAnAmountParamValueIsChecked #6': tooLarge,
    // Go read a list with a number that JSON cannot hold as a blank value
    TestAListComparesAsBoundValues: () => ({
        refusal: {
            status: 400,
            problems: {
                'columns.2.formula.args.1.value.2': {
                    code: 'invalid',
                    message: 'this number is too large',
                },
            },
        },
    }),
    // Go gave the month of an instant in UTC. For the reader in Chicago it is one second before November
    TestDatePartsAndDayBucketsKeepTheUTCDay: withText('"month":11', '"month":10'),
    // Go gave the stored number of a yes or no as the label of its group
    'TestAGroupKeyKeepsAmountsToTheirCurrency #2': recorded =>
        withText('"label":"0"', '"label":"No"')(withText('"label":"1"', '"label":"Yes"')(recorded)),
    // The text of the limit also tells the length of a chain
    TestRunRefusesAFormulaChainThatDoubles: withText(
        'with the formula columns it reads, a formula has at most 32 levels and 1000 nodes',
        'with the columns that it reads, a formula has at most 32 levels and 1000 nodes, and it reads a chain of at most 32 columns'
    ),
    // Go told of the totals only, and nothing told why a cell is blank
    ...Object.fromEntries(
        [
            'TestALookedUpAmountOnAGroupOrTotalInAnotherCurrencyIsBlank',
            'TestARatioAndATotalKeepToTheParamsCurrency',
            'TestASumLookupOverTwoCurrenciesHasNoValueAndANotice',
            ...[2, 3].map(n => `TestAnAmountParamKeepsToItsCurrency #${n}`),
            ...[2, 3, 4, 5, 6, 7].map(n => `TestFilterBoundsKeepTheResult #${n}`),
        ].map(name => [
            name,
            ({ result }: Answer & { result?: unknown }) => ({
                result: withBlankCellsNamed(result as RunResult),
            }),
        ])
    ),
    // A row of `zoo/treats` has no day, so with a range of days we do not read it
    ...Object.fromEntries(
        ['', ' #3', ' #5', ' #7'].map(n => [
            `TestALookupOverAUnionBoundsEachTermInsideAPart${n}`,
            withoutTopics('zoo/treats'),
        ])
    ),
    // Go named a condition that is unknown only on the rows of another page. Its cells had no such notice
    ...Object.fromEntries(
        [2, 3, 4, 5, 6, 7].map(n => [
            `TestAProbedLookupOfARunningValueKeepsTheWholeSelect #${n}`,
            (recorded: Answer) => withoutNotices(recorded),
        ])
    ),
    // The total of no rows has the currency of the source, as in the other cases with an answer of the hook
    'TestAnAggregateOfALookupReadTwiceKeepsTheResult #5': recorded => {
        const { result } = withText('total:[null]', 'total:[\\"USD\\"]')(recorded) as {
            result: RunResult
        }
        const rows = result.rows.map(row => ({
            ...row,
            cells: { ...row.cells, 'fed@currency': 'USD' },
        }))
        return { result: { ...result, rows } }
    },
    // The total of no rows: the three columns have the currency of the totals, and a figure of two sums is 0
    'TestARowsTotalAddsTheRollupsWhenNoBaseRowPasses/no_source_currency': ({
        result,
    }: Answer & { result?: unknown }) => {
        const { rows, ...others } = result as RunResult
        const none = { 'debit@currency': null, 'credit@currency': null, 'gap@currency': null }
        const filled = rows.map(row =>
            row.kind === 'total' ? { ...row, cells: { ...row.cells, ...none, gap: 0 } } : row
        )
        return { result: { ...others, rows: filled } }
    },
    // Go did not count the total here, as it does where the report has rows: 3 rows with a notice of 2
    'TestFillWithNoRowsIsInTheSourceCurrency/capped': withoutRow('g:["lnktinqmzy3gdie","GBP"]'),
    // The schema of the definition has one text for each list of choices
    'TestPivotOrderRefusals #2': withText('order is \\"spec\\"', 'order is spec'),
    // The schema of the definition refuses a null in each list of parts with one text
    'TestPercentOfSectionRefusals/a_null_argument': withText(
        'percentOfSection takes one column, {\\"col\\": <id>}',
        'a formula node is missing'
    ),
    // Go read the lookup of the computed row, and gave a notice for it, though no cell of the report shows it
    ...Object.fromEntries(
        ['', ' #2'].map(n => [
            `TestALookupWhereOverAMixedSumIsNamedOnAComputedRow${n}`,
            (recorded: Answer) =>
                withoutTopics('zoo/animals', 'zoo/keepers')(withoutNotices(recorded)),
        ])
    ),
}

const named = (name: string, runs: readonly number[]) =>
    runs.map(run => (run === 1 ? name : `${name} #${run}`))

/**
 * The collections that no statement of the run reads here. Go joined the records of a link also in a statement that uses no
 * value of them, such as the groups of a report whose rows are closed. No row of them can change the result.
 */
const UNREAD: [topics: string[], runs: string[]][] = [
    [
        ['zoo/ledger_entries'],
        [
            ...named(
                'TestABalanceShapedReportShowsNoLedgerLineToAReaderWithoutAGrant',
                [1, 2, 4, 5]
            ),
            ...named('TestAMixedCellNoticeNamesOnlyColumnsBlankOnThisPage', [7]),
            ...named('TestDetailRowsComputedOnceKeepTheResult', [1, 2]),
            ...named('TestFilterBoundsKeepTheResult', [3, 4, 9, 12, 13, 18]),
            ...named('TestKnownLinksKeepTheResult', [1, 2]),
        ],
    ],
    [['zoo/ledger_accounts'], ['TestAColumnRulesValuesAreAskedOnceAndBound']],
    [
        ['zoo/animals'],
        [
            ...named('TestARunTakesAnyIDForAnOptionsFromSourceParam', [4]),
            ...named('TestRunHeaderLineNamesTheSourcePicksAndAWholeGroup', [2, 4]),
        ],
    ],
    // A condition with no pick or with an empty list reads no field
    [
        ['zoo/stalls'],
        ["a_param's_list/no_pick", 'an_empty_list', 'not_an_empty_list'].map(
            run => `TestASelectInAListKeepsItsResult/${run}`
        ),
    ],
    [['users', 'zoo/sites'], ['TestGroupOnly_ClosedGroupKeepsCells']],
]
const unreadOf = new Map(UNREAD.flatMap(([topics, runs]) => runs.map(run => [run, topics])))

/** The answers of the hooks that Go did not call, because it left the cells of an empty total away. */
const HOOKS: Record<string, HookAnswers> = {
    'TestAnAggregateOfALookupReadTwiceKeepsTheResult #5': { 'zoo.meals': { currency: 'USD' } },
}

function tooLarge(): Answer {
    const message = 'An amount in the report is too large to total.'
    return {
        refusal: { status: 422, problems: { spec: { code: 'amount_too_large', message } } },
    }
}

function withoutTopics(...unread: string[]) {
    return ({ result }: Answer & { result?: unknown }): Answer => {
        const { topics, ...others } = result as RunResult
        return { result: { ...others, topics: topics.filter(topic => !unread.includes(topic)) } }
    }
}

const withoutNotices = ({ result }: Answer & { result?: unknown }): Answer => ({
    result: { ...(result as RunResult), notices: [] },
})

function withTopics(...more: string[]) {
    return ({ result }: Answer & { result?: unknown }): Answer => {
        const { topics, ...others } = result as RunResult
        return { result: { ...others, topics: [...new Set([...topics, ...more])].sort() } }
    }
}

function withRowAfter(id: string, row: ResultRow) {
    return ({ result }: Answer & { result?: unknown }): Answer => {
        const { rows, ...others } = result as RunResult
        const more = rows.flatMap(one => (one.id === id ? [one, row] : [one]))
        return { result: { ...others, rows: more } }
    }
}

function withoutRow(id: string) {
    return ({ result }: Answer & { result?: unknown }): Answer => {
        const { rows, ...others } = result as RunResult
        return { result: { ...others, rows: rows.filter(row => row.id !== id) } }
    }
}

function withText(from: string, to: string) {
    return (recorded: Answer): Answer => JSON.parse(JSON.stringify(recorded).replaceAll(from, to))
}

/**
 * Go left the cells of the total away when no row of a report with groups or of a source with more than one collection passed.
 * A report with no groups had them. Here each total has them.
 */
function withTotalCells(recorded: Answer): Answer {
    if (!('result' in recorded)) return recorded
    const { rows, columns, ...others } = recorded.result as RunResult
    const filled = rows.map(row => {
        if (row.kind !== 'total' || Object.keys(row.cells).length > 0) return row
        const [currency = null] = JSON.parse(row.id.slice('total:'.length) || '[]')
        const cells: typeof row.cells = {}
        for (const { id, aggregate, currencyCell, labelCell } of columns) {
            cells[id] = aggregate === 'sum' || aggregate === 'count' ? 0 : null
            // A looked-up amount carries its currency itself, and here it has none
            const isOfTotals = aggregate || currency !== null
            if (currencyCell && isOfTotals) cells[currencyCell] = currency
            if (labelCell) cells[labelCell] = null
        }
        return { ...row, cells }
    })
    return { result: { ...others, columns, rows: filled } }
}

type Answer = { result: unknown } | { refusal: unknown }

type Values = Readonly<Record<string, unknown>>

/** A case that the engine of the forms runs too. */
interface SharedCase {
    types: Record<string, string>
    values?: Values
    rows?: Values[]
    recordTypes?: Record<string, string>
    record?: Values
    lookupTypes?: Record<string, string>
    lookupRows?: Values[]
}

const SHARED = '../../../shared/internal/lib/forms/fixtures/formula-cases.json'

/** The recording has only the ids of the rows of the shared cases: Go added their columns to the bare tables. */
function addSharedRows(file: RecordedFile) {
    const text = readFileSync(`${import.meta.dirname}/${SHARED}`, 'utf8')
    // As in the recording: a whole number that JavaScript cannot hold
    const whole = text.replace(/(?<=":\s*)\d{16,}(?=[\s,}])/g, n =>
        Number.isSafeInteger(Number(n)) ? n : `{ "$int": "${n}" }`
    )
    const { cases }: { cases: SharedCase[] } = JSON.parse(whole)
    for (const [name, collection] of Object.entries(file.collections)) {
        const [, n, part] = /^zoo_case(\d+)(_record|_lookup)?$/.exec(name) ?? []
        const shared = n && cases[Number(n)]
        if (!shared) continue
        const { types, values, rows = values ? [values] : [] } = shared
        const { recordTypes = {}, record = {}, lookupTypes = {}, lookupRows = [] } = shared
        const tables = {
            _record: { fields: recordTypes, rows: [record] },
            _lookup: { fields: lookupTypes, rows: lookupRows },
        }
        const rec = part || !shared.recordTypes ? {} : { rec: 'row0' }
        const table = part ? tables[part as keyof typeof tables] : { fields: types, rows }
        const links = Object.keys(rec).map(key => [key, 'text'])
        collection.fields = { id: 'text', ...table.fields, ...Object.fromEntries(links) }
        collection.rows = table.rows.map((row, i) => {
            const all: Values = { id: `row${i}`, ...row, ...rec }
            const keys = Object.keys(collection.fields)
            const isDate = (key: string) => collection.fields[key]?.startsWith('date')
            const stored = keys.map(key => {
                const value = all[key] ?? null
                return isDate(key) && value !== null ? Date.parse(String(value)) : value
            })
            file.keys.push(keys)
            return file.records.push([file.keys.length - 1, ...stored]) - 1
        })
        // A money field is a number, and a day is an instant
        for (const [key, type] of Object.entries(table.fields)) {
            collection.fields[key] = { money: 'number', datetime: 'date' }[type] ?? type
        }
    }
}

function readFile(area: string): RecordedFile {
    const file = JSON.parse(readFileSync(`${import.meta.dirname}/corpus/${area}.json`, 'utf8'))
    addSharedRows(file)
    return file
}

/** The changes of a clock from 2015 to 2035. Go read a name that is no zone as UTC. */
function zoneOf(name = 'UTC'): Zone {
    let clock: Intl.DateTimeFormat
    try {
        clock = new Intl.DateTimeFormat('en-US', { timeZone: name, timeZoneName: 'longOffset' })
    } catch {
        return { name: 'UTC', changes: [] }
    }
    const offsetAt = (ms: number) => {
        const text = clock.formatToParts(ms).find(part => part.type === 'timeZoneName')?.value
        const [, sign, hours, minutes] = /GMT([+-])(\d+):(\d+)/.exec(text ?? '') ?? []
        return (sign === '-' ? -1 : 1) * (Number(hours ?? 0) * 60 + Number(minutes ?? 0))
    }
    const hour = 60 * 60_000
    const changes: [number, number][] = [[Date.UTC(2015, 0, 1), offsetAt(Date.UTC(2015, 0, 1))]]
    for (let day = Date.UTC(2015, 0, 2); day < Date.UTC(2035, 0, 1); day += 24 * hour) {
        const last = changes.at(-1)?.[1]
        if (offsetAt(day) === last) continue
        let from = day - 24 * hour
        while (offsetAt(from) === last) from += hour
        changes.push([from, offsetAt(from)])
    }
    return { name, changes }
}

const zones = new Map<string | undefined, Zone>()
function zoneNamed(name: string | undefined): Zone {
    const known = zones.get(name) ?? zoneOf(name)
    zones.set(name, known)
    return known
}

const pathOf = (field: string) => [{ field }]
const optionsOf = (value: string, label: string, group?: string) => ({
    source: 'zoo.animals',
    value: pathOf(value),
    label: pathOf(label),
    ...(group && { group: pathOf(group) }),
})

/** The params of the report that each recorded drill opens. */
const SHIPPED: ReadonlyMap<string, readonly ParamDef[]> = new Map([
    [
        'zoo.drill_target',
        [
            { id: 'period', type: 'dateRange', default: { preset: 'allDates' } },
            {
                id: 'animals',
                type: 'choice',
                multiple: true,
                optionsFrom: optionsOf('id', 'name', 'species'),
            },
            { id: 'species', type: 'choice', optionsFrom: optionsOf('species', 'species') },
            { id: 'fedOn', type: 'date' },
            { id: 'asOf', type: 'asOf' },
            { id: 'note', type: 'text' },
            { id: 'cap', type: 'amount' },
        ],
    ],
])

/** The recording names the stored report where its reader could open it. */
function openTargets(file: RecordedFile, one: RecordedCase): Map<string, DrillTarget> {
    const target = recordedResult(file, one)?.columns.find(({ drill }) => drill)?.drill
    return new Map(target ? [['zoo.drill_target', target]] : [])
}

class Corpus {
    readonly file: RecordedFile
    readonly #databases = new Map<string, DatabaseSync>()
    readonly #answers = new Map<string, Promise<Answer>>()

    constructor(readonly area: string) {
        this.file = readFile(area)
    }

    #database(fixture: string): DatabaseSync {
        const known = this.#databases.get(fixture)
        if (known) return known
        const db = new DatabaseSync(':memory:')
        fillZoo(db, this.file, fixture)
        this.#databases.set(fixture, db)
        return db
    }

    close() {
        for (const db of this.#databases.values()) db.close()
    }

    /** A page after the first one starts where our own page before it ended. */
    async #cursor({ cursor }: RecordedCase): Promise<string | undefined> {
        if (!cursor || 'text' in cursor) return cursor?.text
        const corpus = cursor.area === this.area ? this : new Corpus(cursor.area)
        const before = corpus.file.cases.find(one => one.name === cursor.case)
        if (!before) throw new Error(`there is no case ${cursor.case}`)
        const answer = await corpus.answer(before)
        if (corpus !== this) corpus.close()
        const next = 'result' in answer && (answer.result as RunResult).page?.next
        if (!next) throw new Error(`the case ${cursor.case} has no next page`)
        return next
    }

    answer(one: RecordedCase): Promise<Answer> {
        const known = this.#answers.get(one.name) ?? this.#run(one)
        this.#answers.set(one.name, known)
        return known
    }

    async #run(one: RecordedCase): Promise<Answer> {
        const read = await this.#input(one)
        return 'refusal' in read ? read : answerOf(read, () => runReport(read.input))
    }

    /** The whole report in one page, and as a file. */
    async whole(one: RecordedCase): Promise<{ run: Answer; file: Answer }> {
        const read = await this.#input(one)
        if ('refusal' in read) return { run: read, file: read }
        const run = await answerOf(read, () => wholeRun(read.input))
        const file = await answerOf(read, async () => {
            const { told, result } = await wholeFile(read.input)
            expect(told).toEqual(toldBy(result))
            // The same file when each report with groups takes them from their stream
            expect(await wholeFile(read.input, undefined, 0)).toEqual({ told, result })
            // As a CSV or Excel file has it, with each group open: then SQL counts what the groups hold
            const { options } = read.input
            const open = { ...options, expandAll: true, expand: undefined, collapse: undefined }
            const sheet = { ...read.input, options: open }
            expect(await wholeFile(sheet, undefined, 0)).toEqual(await wholeFile(sheet))
            return result
        })
        return { run, file }
    }

    async #input(one: RecordedCase): Promise<ObservedInput | { refusal: unknown }> {
        const { fixture, user, params = {}, options = {} } = one
        const recorded = one.hooks === undefined ? {} : this.file.parts[one.hooks]
        const answers = HOOKS[one.name] ?? (recorded as HookAnswers)
        const sources = buildSources(zooSources(this.file, fixture, answers), null)
        expect(sources.problems).toEqual({})
        const loaded = loadSpec(this.file.specs[one.spec], sources.sources, SHIPPED)
        if ('refusal' in loaded) return { refusal: loaded.refusal }
        const { timeZone, ...rest } = options
        const { read: reading, seen } = observed(
            nodeRead(this.#database(fixture), visibleTo(this.file, fixture, user))
        )
        const input: RunInput = {
            spec: loaded.spec,
            params,
            options: { ...rest, zone: zoneNamed(timeZone), cursor: await this.#cursor(one) },
            reader: { query: {} } as ReportReader,
            reading: {
                ...reading,
                // The server also names what the rules read
                collections: () => withRules(this.file, fixture, reading.collections()),
            },
            sources,
            drillTargets: async keys => {
                expect(keys).toEqual([...SHIPPED.keys()])
                return openTargets(this.file, one)
            },
            limits: {
                foldCap: one.limits?.foldCap,
                pageCap: one.limits?.maxPage,
                rowCap: one.limits?.rowCap,
            },
        }
        return { input, seen }
    }
}

interface ObservedInput {
    readonly input: RunInput
    /** The statements of the runs with this input. */
    readonly seen: readonly Statement[]
}

async function answerOf({ seen }: ObservedInput, run: () => Promise<unknown>): Promise<Answer> {
    try {
        return { result: await run() }
    } catch (error) {
        if (error instanceof RunRefused) return { refusal: error.refusal }
        throw error
    } finally {
        // Also for a refused run: the server got these statements
        expect(seen.flatMap(textProblems)).toEqual([])
    }
}

/** The recording names no cursor. */
function comparable(answer: Answer, recorded: Answer): Answer {
    if (!('result' in answer) || !('result' in recorded)) return answer
    const result = answer.result as RunResult
    if (!result.page) return answer
    const { next, ...page } = result.page
    return { result: { ...result, page: { ...page, ...(next && { next: '<cursor>' }) } } }
}

/** The views that the columns and the filter of the report read. */
function viewsOf(file: RecordedFile, { fixture, spec }: RecordedCase): string[] {
    const { sources, tables } = buildSources(zooSources(file, fixture, {}), null)
    const loaded = loadSpec(file.specs[spec], sources, SHIPPED)
    if ('refusal' in loaded) return []
    const used = [...loaded.spec.plan.usedSources]
    const parts = used.flatMap(({ key }) => tables.get(key)?.parts ?? [])
    const read = parts.map(({ collection }) => collection)
    return read.filter(topic => tablesOfView(file, fixture, topic).length > 0)
}

function wantedOf(file: RecordedFile, one: RecordedCase): Answer {
    if (one.refusal) {
        const { status, problems } = one.refusal
        return { refusal: { status, problems } }
    }
    const result = recordedResult(file, one)
    // PocketBase named the tables of a view, and here the view has rows of its own
    const views = viewsOf(file, one)
    const tables = views.flatMap(topic => tablesOfView(file, one.fixture, topic))
    const others = result?.topics.filter(topic => !tables.includes(topic)) ?? []
    return { result: { ...result, topics: [...new Set([...others, ...views])].sort() } }
}

describe.each(AREAS)('%s', area => {
    const corpus = new Corpus(area)
    afterAll(() => corpus.close())

    test.each(corpus.file.cases)('$name', async one => {
        const answer = await corpus.answer(one)
        const recorded = withTotalCells(wantedOf(corpus.file, one))
        const changed = CHANGED[one.name]?.(recorded) ?? recorded
        const unread = unreadOf.get(one.name)
        const wanted = unread ? withoutTopics(...unread)(changed) : changed
        expect(comparable(answer, wanted)).toEqual(wanted)
    })

    // A page after the first one is no file
    test.each(corpus.file.cases.filter(({ cursor }) => !cursor))('$name as a file', async one => {
        const { run, file } = await corpus.whole(one)
        expect(file).toEqual(run)
    })
})
