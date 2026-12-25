import {
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    compilePage,
    type PageInput,
    type PagePlan,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    compileWhole,
    type GroupPagePlan,
    groupKeyOf,
    LEVEL,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { assemble, type Entry } from '@tinycld/core/server/internal/reports/engine/run/assemble'
import { printOf } from '@tinycld/core/server/internal/reports/engine/run/group-cursor'
import {
    checkValues,
    type GroupedInput,
    type GroupedPage,
    isTotal,
    PastRows,
} from '@tinycld/core/server/internal/reports/engine/run/grouped'
import { readLayout } from '@tinycld/core/server/internal/reports/engine/run/layout'
import { readChildren } from '@tinycld/core/server/internal/reports/engine/run/nest'
import { markedPlaces } from '@tinycld/core/server/internal/reports/engine/run/notices'
import {
    badCursor,
    decoded,
    encoded,
    isKeyValue,
    type KeyValue,
    keyValuesOf,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import type { PivotColumns } from '@tinycld/core/server/internal/reports/engine/run/pivot'
import { type RawRow, wholesOf } from '@tinycld/core/server/internal/reports/engine/run/result'
import type { Notice } from '@tinycld/core/shared/internal/reports/types'

// A report with a pivot, a layout or child rows. Each page has all of its groups, so only the detail rows go over more than
// one page.

export interface WholeInput extends GroupedInput {
    readonly pivot?: PivotColumns
    /** The most rows of all levels. */
    readonly rowCap: number
}

export interface WholePage extends GroupedPage {
    readonly notices: readonly Notice[]
}

/** The last detail row of a page: the key of its group, and its sort values. */
interface Place {
    readonly group: string
    readonly values: readonly KeyValue[]
}

function readPlace(text: string, print: string): Place {
    const cursor = decoded(text)
    if (typeof cursor !== 'object' || cursor === null) throw badCursor()
    const { w, g: group, d: values }: Record<string, unknown> = { ...cursor }
    if (w !== print || typeof group !== 'string' || !Array.isArray(values)) throw badCursor()
    if (!values.every(value => isKeyValue(value))) throw badCursor()
    return { group, values }
}

const rowCapNotice = (count: number): Notice => ({
    code: 'rowCap',
    message: `The report shows its first ${count} rows.`,
    count,
})

class Whole {
    readonly #depth: number

    constructor(readonly input: WholeInput) {
        this.#depth = input.facts.plan.groups.length
    }

    #rows() {
        const { facts } = this.input
        return new ReportRows(facts.plan, facts.tables, facts)
    }

    async #readLevels(isEmpty: boolean) {
        const { facts, expansion, pivot, rowCap, drills } = this.input
        const input = { expansion, isEmpty, pivot: pivot?.columns, drills: drills?.open }
        const groups = await withFacts(() => compileWhole(this.#rows(), input, rowCap))
        return { groups, rows: await facts.all<RawRow>(groups.statement) }
    }

    /** With no row at all, the sources tell the currency of the total. */
    async #readGroups() {
        const found = await this.#readLevels(false)
        return found.rows.some(isTotal) ? found : this.#readLevels(true)
    }

    #print({ levels }: GroupPagePlan) {
        const { facts, viewSort, expansion } = this.input
        const view = viewSort.map(({ column, isDescending }) => [column.column.id, isDescending])
        return printOf(levels, [facts.plan.spec, view, expansion.text])
    }

    async run(): Promise<WholePage> {
        const { viewSort, limit, shapeOf, rowCap, cursor, facts } = this.input
        const { groups, rows: found } = await this.#readGroups()
        const rows = found.slice(0, rowCap)
        const totals = rows.filter(isTotal)
        const plan = await withFacts(() =>
            compilePage(this.#rows(), { viewSort, limit, rows: { leaves: [], after: new Map() } })
        )
        const layout = await readLayout(facts, groups, found)
        const shape = shapeOf(plan, { ...groups, layout })
        const isCut = found.slice(rowCap).some(row => Number(row[LEVEL]) <= 1)
        const levels = { levels: rows, isCut }
        const closed = await withFacts(() =>
            assemble(shape, { ...levels, details: [], leaves: [] })
        )
        const open = facts.plan.pivot ? [] : closed.filter(entry => this.#isOpen(entry))
        this.#checkSize(closed, open)
        const place = cursor === undefined ? undefined : readPlace(cursor, this.#print(groups))
        const wholes = wholesOf(groups.wholes, groups.currencies.length, totals)
        const keys = open.map(entry => this.#keyOf(entry, groups))
        const { leaves, details, isLast } = await this.#readDetails(keys, place, plan, wholes)
        const children = await readChildren(facts, details, { cap: rowCap })
        const entries =
            details.length > 0
                ? await withFacts(() => assemble(shape, { ...levels, details, leaves, children }))
                : closed
        const last = details.at(-1)
        const lastEntry = entries.findLast(({ detail }) => detail)
        const next =
            !isLast && last && lastEntry
                ? encoded({
                      w: this.#print(groups),
                      g: keyText(this.#keyOf(lastEntry, groups)),
                      d: keyValuesOf(plan.keys, last),
                  })
                : undefined
        const hasPage = open.length > 0 || place !== undefined
        return {
            shape,
            totals,
            entries: windowOf(entries, place && `g:${place.group}`, isLast),
            page: hasPage ? { size: details.length, ...(next && { next }) } : null,
            conditions: [
                ...markedPlaces(groups.probes, totals),
                ...(layout?.conditions ?? []),
                ...markedPlaces(plan.probes, details),
            ],
            notices: [
                ...(found.length > rowCap ? [rowCapNotice(rowCap)] : []),
                ...children.notices,
            ],
        }
    }

    #isOpen({ row }: Entry) {
        return row.kind === 'group' && row.expanded === true && row.level === this.#depth
    }

    #keyOf({ trail }: Entry, { currencies }: GroupPagePlan) {
        return groupKeyOf(trail.at(-1) ?? {}, this.#depth, currencies.length)
    }

    #checkSize(closed: readonly Entry[], open: readonly Entry[]) {
        const { refuseOver, cursor, topics } = this.input
        if (!refuseOver || cursor !== undefined) return
        const inside = open.reduce((sum, { trail }) => sum + Number(trail.at(-1)?.cnt ?? 0), 0)
        if (closed.length + inside > refuseOver) throw new PastRows(topics())
    }

    /** One page of the detail rows of all open groups, in the order of the result. */
    async #readDetails(
        keys: readonly GroupKey[],
        place: Place | undefined,
        plan: PagePlan,
        wholes: PageInput['wholes']
    ) {
        const { facts, viewSort, limit } = this.input
        const start = place ? keys.findIndex(key => keyText(key) === place.group) : 0
        // The group of the cursor is closed now, or it is no longer there
        if (start < 0) throw badCursor()
        if (place) checkValues(plan, place.values)
        const leaves = keys.slice(start)
        if (leaves.length === 0) return { leaves, details: [], isLast: true }
        const after = new Map(place ? [[0, place.values]] : [])
        const page = await withFacts(() =>
            compilePage(this.#rows(), { viewSort, limit, rows: { leaves, after }, wholes })
        )
        const found = await facts.all<RawRow>(page.statement)
        return { leaves, details: found.slice(0, limit), isLast: found.length <= limit }
    }
}

const isDetail = ({ row }: Entry) => row.kind === 'detail'

/** The rows of one page. The rows at the end of the report are on each page. */
function windowOf(entries: readonly Entry[], group: string | undefined, isLast: boolean): Entry[] {
    let start = group === undefined ? 0 : entries.findIndex(({ row }) => row.id === group) + 1
    if (group !== undefined && entries[start]?.row.kind === 'opening') start += 1
    const end = isLast ? entries.length : entries.findLastIndex(isDetail) + 1
    const isEnd = ({ row }: Entry) =>
        row.kind === 'total' || (row.kind === 'computed' && !row.section)
    return [...entries.slice(start, end), ...entries.slice(Math.max(start, end)).filter(isEnd)]
}

export const readWhole = (input: WholeInput): Promise<WholePage> => new Whole(input).run()
