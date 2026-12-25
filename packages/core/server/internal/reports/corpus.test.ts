import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import { type RunInput, runReport } from '@tinycld/core/server/internal/reports/engine/run/run'
import { buildSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import { nodeRead } from '@tinycld/core/server/internal/reports/engine/testing/node-read'
import {
    fillZoo,
    type HookAnswers,
    type RecordedCase,
    type RecordedFile,
    recordedResult,
    tablesOfView,
    visibleTo,
    withRules,
    zooSources,
} from '@tinycld/core/server/internal/reports/engine/testing/zoo'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { loadSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import type { ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import type { Zone } from '@tinycld/core/shared/internal/reports/zone'
import { afterAll, describe, expect, test } from 'vitest'

// The recorded runs of the Go engine give the same results here. `docs/v1/reports-baseline.md` tells how they were made.

const AREAS = ['flat', 'groups'] as const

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
    'TestASelectInAListOnOtherSourcesKeepsItsResult/a_select_of_a_union_source': ({
        result,
    }: Answer & { result?: unknown }) => {
        const { topics, ...others } = result as RunResult
        const unread = ['zoo/animals', 'zoo/treats']
        return { result: { ...others, topics: topics.filter(topic => !unread.includes(topic)) } }
    },
    // JavaScript cannot hold the amount 9007199254740993
    TestRunTotalsMoneyExactly: () => ({
        refusal: {
            status: 422,
            problems: {
                spec: {
                    code: 'amount_too_large',
                    message: 'An amount in the report is too large to total.',
                },
            },
        },
    }),
}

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
            cells[id] = aggregate === 'sum' ? 0 : null
            if (currencyCell) cells[currencyCell] = currency
            if (labelCell) cells[labelCell] = null
        }
        return { ...row, cells }
    })
    return { result: { ...others, columns, rows: filled } }
}

type Answer = { result: unknown } | { refusal: unknown }

const readFile = (area: string): RecordedFile =>
    JSON.parse(readFileSync(`${import.meta.dirname}/corpus/${area}.json`, 'utf8'))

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

class Corpus {
    readonly file: RecordedFile
    readonly #databases = new Map<string, DatabaseSync>()
    readonly #answers = new Map<string, Promise<Answer>>()

    constructor(area: string) {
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
        const before = this.file.cases.find(one => one.name === cursor.case)
        if (!before) throw new Error(`there is no case ${cursor.case}`)
        const answer = await this.answer(before)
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
        const { fixture, user, params = {}, options = {} } = one
        const answers = (one.hooks === undefined ? {} : this.file.parts[one.hooks]) as HookAnswers
        const sources = buildSources(zooSources(this.file, fixture, answers), null)
        expect(sources.problems).toEqual({})
        const loaded = loadSpec(this.file.specs[one.spec], sources.sources)
        if ('refusal' in loaded) return { refusal: loaded.refusal }
        const { timeZone, ...rest } = options
        const reading = nodeRead(this.#database(fixture), visibleTo(this.file, fixture, user))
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
            limits: { foldCap: one.limits?.foldCap },
        }
        try {
            return { result: await runReport(input) }
        } catch (error) {
            if (error instanceof RunRefused) return { refusal: error.refusal }
            throw error
        }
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
    const loaded = loadSpec(file.specs[spec], sources)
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
        const wanted = CHANGED[one.name]?.(recorded) ?? recorded
        expect(comparable(answer, wanted)).toEqual(wanted)
    })
})
