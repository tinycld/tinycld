import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    compilePage,
    compileTotals,
    type ViewSort,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { NotBuilt } from '@tinycld/core/server/internal/reports/engine/compile/value'
import { type Read, ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    paramLines,
    readRunValues,
    shownValue,
    valueLines,
} from '@tinycld/core/server/internal/reports/engine/run/header'
import { cursorOf, pageLimit } from '@tinycld/core/server/internal/reports/engine/run/paging'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import {
    detailRow,
    emptyTotals,
    type Heading,
    mixedColumns,
    type RawRow,
    resultColumn,
    type Shape,
    shownCells,
    totalRow,
} from '@tinycld/core/server/internal/reports/engine/run/result'
import type { BuiltSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import type { LoadedSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import {
    resolvedParams,
    resolveParams,
} from '@tinycld/core/shared/internal/reports/definition/params'
import type { Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { Notice, ResultRow, RunResult } from '@tinycld/core/shared/internal/reports/types'
import { dayBounds, type Zone } from '@tinycld/core/shared/internal/reports/zone'

export interface RunOptions {
    /** The day of the reader. Without it, the day of now on the clock of the reader. */
    readonly today?: string
    /** The clock of the reader. Without it, UTC. */
    readonly zone?: Zone
    /** The most rows of the page. */
    readonly limit?: number
    /** `page.next` of the page before. */
    readonly cursor?: string
    /** The sort that the reader chose. It comes before the one of the definition. */
    readonly sort?: readonly { readonly col: string; readonly dir?: string }[]
}

export interface RunLimits {
    /** The time for the work of one statement. */
    readonly timeoutMs?: number
    /** The most rows of one page. */
    readonly pageCap?: number
}

export interface RunInput {
    readonly spec: LoadedSpec
    readonly params: Readonly<Record<string, unknown>>
    readonly options: RunOptions
    readonly reader: ReportReader
    /** An open read with the rights of the reader. */
    readonly reading: Read
    readonly sources: BuiltSources
    /** The report runs again at each change, also when a source has `notLive`. */
    readonly live?: boolean
    readonly limits?: RunLimits
    readonly signal?: AbortSignal
}

const TIMEOUT_MS = 10_000
const MOST_SORT_KEYS = 10
const UTC: Zone = { name: 'UTC', changes: [] }
const DAY_MS = 24 * 60 * 60_000

function todayOf({ today, zone = UTC }: RunOptions): string {
    if (today) {
        if (isIsoDay(today)) return today
        throw new Refused('options.today', 'today is YYYY-MM-DD')
    }
    const now = Date.now()
    const dayAt = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    // A clock is less than a day from UTC
    const days = [now - DAY_MS, now, now + DAY_MS].map(dayAt)
    const isNow = (day: string) => {
        const [start, end] = dayBounds(day, zone)
        return start <= now && now < end
    }
    return days.find(isNow) ?? dayAt(now)
}

async function fiscalStart({ sources, reader }: RunInput, { base }: Plan): Promise<number> {
    const month = (await sources.tables.get(base.key)?.entry.fiscalStartMonth?.(reader)) ?? 1
    return Number.isInteger(month) && month >= 1 && month <= 12 ? month : 1
}

/** The sort keys that the reader chose. */
function viewSortOf(plan: Plan, keys: RunOptions['sort'] = []): ViewSort[] {
    if (keys.length > MOST_SORT_KEYS) {
        throw new Refused('options.sort', `a run sorts by at most ${MOST_SORT_KEYS} columns`)
    }
    if (keys.length > 0 && plan.pivot) {
        throw new Refused('options.sort', 'a pivot report has no opened rows to sort')
    }
    const label = plan.spec.detail?.label
    const seen = new Set<string>()
    return keys.flatMap(({ col, dir = '' }, i) => {
        const at = `options.sort.${i}`
        const column = plan.byId.get(col)
        if (!column || column.column.hidden) {
            throw new Refused(`${at}.col`, `the report has no column "${col}"`, 'unknown_column')
        }
        if (seen.has(col)) throw new Refused(`${at}.col`, 'a column sorts once')
        if (dir !== '' && dir !== 'asc' && dir !== 'desc') {
            throw new Refused(`${at}.dir`, 'dir is asc or desc')
        }
        // The first column shows the label of the row, and sorts by it
        const byLabel = column === plan.columns[0] ? label : undefined
        if (column.nest > 0 && !byLabel) {
            throw new Refused(`${at}.col`, 'a child row column is not a sort key')
        }
        seen.add(col)
        // It is blank on each row
        if (column.column.writeIn) return []
        return [{ column, label: byLabel, isDescending: dir === 'desc' }]
    })
}

/** The headings, and the columns that `showWhen` leaves out of this run. */
async function readHeadings(facts: RunFacts) {
    const formulas = facts.plan.columns.flatMap(({ column, at }) =>
        (['heading', 'showWhen'] as const).flatMap(part => {
            const node = column[part]
            return node ? [{ id: column.id, part, node, at: `${at}.${part}` }] : []
        })
    )
    const values = await readRunValues(formulas, facts)
    const headings = new Map<string, Heading>()
    const left = new Set<string>()
    for (const [i, { id, part }] of formulas.entries()) {
        const value = values[i]
        const shown = value && shownValue(value)
        if (part === 'heading' && shown) headings.set(id, shown)
        if (part === 'showWhen' && !value?.isUnset && !value?.value) left.add(id)
    }
    return { headings, left }
}

/** The collections whose changes run the report again. */
function topicsOf({ sources, reading, live }: RunInput): Pick<RunResult, 'topics' | 'manual'> {
    const topics = new Set(reading.collections())
    const used = [...sources.tables.values()].filter(({ parts }) =>
        parts.some(({ collection }) => topics.has(collection))
    )
    if (!live && used.some(({ entry }) => entry.notLive)) return { topics: [], manual: true }
    for (const { entry } of used) for (const name of entry.watch ?? []) topics.add(name)
    return { topics: [...topics].sort() }
}

function noticesOf({ aliased }: LoadedSpec, mixed: string[]): Notice[] {
    const notices: Notice[] = []
    if (aliased.length > 0) {
        notices.push({
            code: 'aliased',
            message: 'Some fields of the report were renamed; it uses their new names.',
            aliases: aliased.map(alias => ({ ...alias })),
        })
    }
    if (mixed.length > 0) {
        notices.push({
            code: 'mixedCurrency',
            message: 'Amounts in different currencies are totalled apart, one row per currency.',
            columns: mixed,
        })
    }
    return notices
}

const byId = (a: ResultRow, b: ResultRow) => (a.id < b.id ? -1 : Number(a.id > b.id))

/** The rows of a report with no groups: a page of detail rows, then the totals. */
async function flatResult(input: RunInput, facts: RunFacts, viewSort: readonly ViewSort[]) {
    const { spec, options, limits, sources } = input
    const { plan } = spec
    const { headings, left } = await readHeadings(facts)
    const reportRows = () => new ReportRows(plan, sources.tables, facts)

    const totals = await withFacts(() => compileTotals(reportRows()))
    // Without a total row, the totals only show if there is more than one currency
    const hasTotals = !plan.spec.noTotal || totals.names.length > 1
    const totalRows = hasTotals ? await facts.all<RawRow>(totals.statement) : []

    const limit = pageLimit(options.limit, limits?.pageCap)
    const shownSort = viewSort.filter(({ column }) => !left.has(column.column.id))
    const page = await withFacts(() =>
        compilePage(reportRows(), { viewSort: shownSort, limit, cursor: options.cursor })
    )
    const found = await facts.all<RawRow>(page.statement)
    const rows = found.slice(0, limit)
    const last = rows.at(-1)
    const next = found.length > limit && last && cursorOf(page.keys, last)
    const lines = await valueLines(facts)

    const currencyOf: Shape['currencyOf'] = source => facts.currencyOf(source)
    const shape: Shape = { plan, page, left, headings, currencyOf }
    const mixed = mixedColumns(shape, totals, totalRows)
    // A source tells its currency only when a part of the answer needs it
    const { columns, shown } = await withFacts(() => {
        const totalled = totalRows.length > 0 ? totalRows : [emptyTotals(shape, totals)]
        const ends = plan.spec.noTotal ? [] : totalled.map(row => totalRow(shape, totals, row))
        return {
            columns: shownCells(shape).map(cell => ({
                ...resultColumn(shape, cell),
                ...(mixed.includes(cell.plan.column.id) && { mixedCurrency: true }),
            })),
            shown: [...rows.map(row => detailRow(shape, row)), ...ends.sort(byId)],
        }
    })
    return {
        columns,
        rows: shown,
        notices: noticesOf(spec, mixed),
        page: { size: rows.length, ...(next && { next }) },
        lines,
    }
}

async function run(input: RunInput): Promise<RunResult> {
    const { spec, reader, reading, sources, options, limits, signal } = input
    const { plan } = spec
    if (plan.groups.length > 0 || plan.pivot || plan.nest.length > 0 || plan.spec.layout) {
        throw new NotBuilt('group, pivot, child row or layout')
    }
    for (const { key } of plan.usedSources) await sources.tables.get(key)?.entry.admit?.(reader)
    const defs = plan.spec.params ?? []
    const params = resolveParams(defs, input.params, {
        today: todayOf(options),
        fiscalStart: await fiscalStart(input, plan),
    })
    const facts = new RunFacts({
        plan,
        params,
        zone: options.zone ?? UTC,
        tables: sources.tables,
        reader,
        reading,
        limits: { timeoutMs: limits?.timeoutMs ?? TIMEOUT_MS, signal },
    })
    const { lines, ...result } = await flatResult(input, facts, viewSortOf(plan, options.sort))
    const headerLines = [...(await paramLines(facts)), ...lines]
    const heading = await sources.tables.get(plan.base.key)?.entry.heading?.(reader)
    return {
        ...result,
        ...topicsOf(input),
        ...(heading?.trim() && { heading: heading.trim() }),
        params: resolvedParams(defs, params),
        headerLines,
    }
}

/** Runs a report for its reader. It throws `RunRefused` for a wrong param or option, and for an amount that is too large. */
export async function runReport(input: RunInput): Promise<RunResult> {
    try {
        return await run(input)
    } catch (error) {
        if (error instanceof Refused) {
            const { status, path, code, message } = error
            throw new RunRefused({ status, problems: { [path]: { code, message } } })
        }
        if (error instanceof ReadFailure && error.code === 'amount_too_large') {
            const message = 'An amount in the report is too large to total.'
            throw new RunRefused({
                status: 422,
                problems: { spec: { code: 'amount_too_large', message } },
            })
        }
        // Also null, of a call with no memory left
        throw error
    }
}
