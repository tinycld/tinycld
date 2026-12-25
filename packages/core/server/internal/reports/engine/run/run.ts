import {
    Expansion,
    type FoldOptions,
    type GroupKey,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    compilePage,
    type PagePlan,
    type ViewSort,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { compileTotals } from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import type { LevelPlan } from '@tinycld/core/server/internal/reports/engine/compile/levels'
import { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { type Read, ReadFailure } from '@tinycld/core/server/internal/reports/engine/read'
import {
    assemble,
    detailEntries,
    type GroupedShape,
    mixedColumns,
} from '@tinycld/core/server/internal/reports/engine/run/assemble'
import {
    type DrillTargets,
    readDrills,
} from '@tinycld/core/server/internal/reports/engine/run/drill'
import { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    type GroupedInput,
    readGrouped,
    readOpenings,
} from '@tinycld/core/server/internal/reports/engine/run/grouped'
import {
    paramLines,
    readRunValues,
    shownValue,
    valueLines,
} from '@tinycld/core/server/internal/reports/engine/run/header'
import type { LayoutRows } from '@tinycld/core/server/internal/reports/engine/run/layout'
import { childCells, readChildren } from '@tinycld/core/server/internal/reports/engine/run/nest'
import {
    markedPlaces,
    noticesOf,
    pivotNotices,
} from '@tinycld/core/server/internal/reports/engine/run/notices'
import {
    badCursor,
    cursorOf,
    pageLimit,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import { readPivot } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import { RunRefused } from '@tinycld/core/server/internal/reports/engine/run/refused'
import {
    type Heading,
    type RawRow,
    resultColumns,
    type Shape,
    shownCells,
    wholesOf,
} from '@tinycld/core/server/internal/reports/engine/run/result'
import { readWhole } from '@tinycld/core/server/internal/reports/engine/run/whole'
import type { BuiltSources } from '@tinycld/core/server/internal/reports/engine/sources/build'
import type { ReportReader } from '@tinycld/core/server/internal/reports/source-types'
import { isIsoDay } from '@tinycld/core/shared/internal/reports/dates'
import { checkReaderSort } from '@tinycld/core/shared/internal/reports/definition/check'
import type { LoadedSpec } from '@tinycld/core/shared/internal/reports/definition/load'
import {
    resolvedParams,
    resolveParams,
} from '@tinycld/core/shared/internal/reports/definition/params'
import type { Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import { Refused } from '@tinycld/core/shared/internal/reports/definition/problems'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'
import { dayBounds, type Zone } from '@tinycld/core/shared/internal/reports/zone'

export interface RunOptions extends FoldOptions {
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
    /** The most rows of the levels in a report with a pivot, a layout or child rows. It has all of them on each page. */
    readonly rowCap?: number
    /** The most groups that a run opens or closes by their keys. */
    readonly foldCap?: number
    /** Stop with `PastRows` before the detail rows are read, when the answer has more rows than this. */
    readonly refuseOver?: number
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
    /** Without it, no figure opens another report. */
    readonly drillTargets?: DrillTargets
    readonly limits?: RunLimits
    readonly signal?: AbortSignal
}

const TIMEOUT_MS = 10_000
const ROW_CAP = 5000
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

async function fiscalStartOf({ sources, reader }: RunInput, { base }: Plan): Promise<number> {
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
        checkReaderSort(plan, column, byLabel, `${at}.col`)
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

/** What the run reads before its rows. */
type RunParts = Pick<Shape, 'headings' | 'left'>

/** What the rows of the levels give to the shape of the result. */
interface LevelParts {
    readonly levels: readonly LevelPlan[]
    readonly currencies: readonly string[]
    readonly layout?: LayoutRows
}

/** The columns whose totals can have another currency than the source of the column. */
function carriedColumns({ levels, layout }: LevelParts): Set<string> {
    const computed = [...(layout?.plans.values() ?? [])].flatMap(({ cells }) => cells)
    const cells = [...levels.flatMap(({ cells, opening }) => [...cells, ...opening]), ...computed]
    return new Set(cells.filter(cell => cell.codeName).map(cell => cell.plan.column.id))
}

class ReportRun {
    readonly #expansion: Expansion

    constructor(
        readonly input: RunInput,
        readonly facts: RunFacts,
        readonly viewSort: readonly ViewSort[],
        readonly limit: number
    ) {
        this.#expansion = new Expansion(input.spec.plan, input.options, input.limits?.foldCap)
    }

    get #rowCap() {
        return this.input.limits?.rowCap ?? ROW_CAP
    }

    #rows() {
        return new ReportRows(this.facts.plan, this.facts.tables, this.facts)
    }

    /** The totals. With no row at all, the sources tell their currency. */
    async #readTotals() {
        const read = async (isEmpty: boolean) => {
            const input = { expansion: this.#expansion, isEmpty }
            const totals = await withFacts(() => compileTotals(this.#rows(), input))
            return { ...totals, rows: await this.facts.all<RawRow>(totals.statement) }
        }
        const totals = await read(false)
        return totals.rows.length > 0 ? totals : read(true)
    }

    /** The rows of a report with no groups: a page of detail rows, then the totals. */
    async flat(parts: RunParts) {
        const { facts, viewSort, limit } = this
        const { cursor } = this.input.options
        const { rows: totals, level, currencies, wholes, probes } = await this.#readTotals()
        const page = await withFacts(() =>
            compilePage(this.#rows(), {
                viewSort,
                limit,
                rows: cursor === undefined ? undefined : { cursor },
                wholes: wholesOf(wholes, currencies.length, totals),
            })
        )
        const found = await facts.all<RawRow>(page.statement)
        const rows = found.slice(0, limit)
        const last = rows.at(-1)
        const next = found.length > limit && last && cursorOf(page.keys, last)
        const shape: GroupedShape = {
            ...this.#shape(page, { levels: [level], currencies }, parts),
            openings: new Map(),
            isFilled: () => false,
        }
        const children = await readChildren(facts, rows, this.#rowCap)
        const entries = await withFacts(() => [
            ...rows.flatMap(row => detailEntries(shape, row, children)),
            ...assemble(shape, { levels: totals, details: [], leaves: [] }),
        ])
        return {
            shape,
            totals,
            entries,
            notices: children.notices,
            conditions: [...markedPlaces(probes, totals), ...markedPlaces(page.probes, rows)],
            page: { size: rows.length, ...(next && { next }) },
        }
    }

    #shape(page: PagePlan, parts: LevelParts, { headings, left }: RunParts) {
        const { facts } = this
        return {
            ...parts,
            headings,
            left,
            page,
            children: childCells(facts),
            plan: facts.plan,
            carried: carriedColumns(parts),
            currencyOf: (source: SourceDefinition) => facts.currencyOf(source),
            isOpen: (key: GroupKey, level: number) => this.#expansion.has(key, level),
        }
    }

    async grouped(parts: RunParts) {
        const { facts, viewSort, limit, input } = this
        const openings = await readOpenings(facts)
        const pivot = await readPivot(facts)
        const { params: posted, drillTargets: targets } = input
        const drills = await readDrills(facts, { posted, targets, pivot, left: parts.left })
        const shared: GroupedInput = {
            facts,
            drills,
            viewSort,
            limit,
            expansion: this.#expansion,
            cursor: input.options.cursor,
            refuseOver: input.limits?.refuseOver,
            topics: () => topicsOf(input),
            shapeOf: (page, { levels, currencies, layout, isFilled }) => ({
                ...this.#shape(page, { levels, currencies, layout }, parts),
                openings,
                isFilled,
                pivot,
                drills,
            }),
        }
        const isWhole = pivot || facts.plan.nest.length > 0 || facts.plan.spec.layout
        if (!isWhole) return { ...(await readGrouped(shared)), notices: [] }
        const result = await readWhole({ ...shared, pivot, rowCap: this.#rowCap })
        return { ...result, notices: [...pivotNotices(pivot), ...result.notices] }
    }
}

async function resultOf(input: RunInput, facts: RunFacts) {
    const { spec, options, limits } = input
    const { plan } = spec
    const viewSort = viewSortOf(plan, options.sort)
    const parts = await readHeadings(facts)
    const shownSort = viewSort.filter(({ column }) => !parts.left.has(column.column.id))
    const report = new ReportRun(input, facts, shownSort, pageLimit(options.limit, limits?.pageCap))
    const { shape, totals, entries, conditions, page, notices } =
        plan.groups.length > 0 ? await report.grouped(parts) : await report.flat(parts)
    const lines = await valueLines(facts)
    const mixed = mixedColumns(shape, totals, shape.currencies)
    // A source tells its currency only when a part of the answer needs it
    const columns = await withFacts(() => resultColumns(shape, mixed))
    const rows = entries.map(({ row }) => row)
    const apart = columns.filter(({ mixedCurrency }) => mixedCurrency).map(({ id }) => id)
    const isBlank = new Set(entries.flatMap(entry => entry.mixed))
    const blank = shownCells(shape).flatMap(({ plan: { column } }) =>
        isBlank.has(column.id) ? [column.id] : []
    )
    const amounts = { apart, blank, conditions: new Set(conditions) }
    return { columns, rows, notices: noticesOf(spec, notices, amounts), page, lines }
}

async function run(input: RunInput): Promise<RunResult> {
    const { spec, reader, reading, sources, options, limits, signal } = input
    const { plan } = spec
    if (plan.pivot && options.cursor !== undefined) throw badCursor()
    for (const { key } of plan.usedSources) await sources.tables.get(key)?.entry.admit?.(reader)
    const defs = plan.spec.params ?? []
    const today = todayOf(options)
    const fiscalStart = await fiscalStartOf(input, plan)
    const params = resolveParams(defs, input.params, { today, fiscalStart })
    const facts = new RunFacts({
        plan,
        params,
        fiscalStart,
        zone: options.zone ?? UTC,
        tables: sources.tables,
        reader,
        reading,
        limits: { timeoutMs: limits?.timeoutMs ?? TIMEOUT_MS, signal },
    })
    const { lines, ...result } = await resultOf(input, facts)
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
