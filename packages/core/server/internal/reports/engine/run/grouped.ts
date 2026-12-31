import {
    type Expansion,
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    compilePage,
    type PageInput,
    type PagePlan,
    type ViewSort,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    compileGroups,
    type GroupPagePlan,
    groupKeyOf,
    LEVEL,
    PLACE,
    PLACES,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import { ReportRows } from '@tinycld/core/server/internal/reports/engine/compile/report'
import { ROW_ID } from '@tinycld/core/server/internal/reports/engine/compile/select'
import {
    assemble,
    type Entry,
    type GroupedShape,
    groupId,
    type OpeningValue,
    totalId,
} from '@tinycld/core/server/internal/reports/engine/run/assemble'
import type { RunDrills } from '@tinycld/core/server/internal/reports/engine/run/drill'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    type GroupCursor,
    groupCursorText,
    MOST_HELD,
    printOf,
    readGroupCursor,
    type ShownGroup,
} from '@tinycld/core/server/internal/reports/engine/run/group-cursor'
import { readRunValues, shownValue } from '@tinycld/core/server/internal/reports/engine/run/header'
import { markedPlaces } from '@tinycld/core/server/internal/reports/engine/run/notices'
import {
    badCursor,
    isKeyValue,
    type KeyValue,
    keyValuesOf,
} from '@tinycld/core/server/internal/reports/engine/run/paging'
import { type RawRow, wholesOf } from '@tinycld/core/server/internal/reports/engine/run/result'
import type { RunResult } from '@tinycld/core/shared/internal/reports/types'

// A page of a report with groups. The first statement gives the groups of the page with their totals, and the second one the
// detail rows of those that are open.

/** The answer would have more rows than the caller takes. */
export class PastRows extends Error {
    /** `read`: what the run read up to now, so the caller knows when to run it again. */
    constructor(readonly read: Pick<RunResult, 'topics' | 'manual'>) {
        super('the report has more rows than asked for')
        this.name = 'PastRows'
    }
}

export interface GroupedInput {
    readonly facts: RunFacts
    readonly expansion: Expansion
    readonly viewSort: readonly ViewSort[]
    readonly limit: number
    readonly cursor?: string
    readonly refuseOver?: number
    readonly drills?: RunDrills
    /** What the run read up to now. */
    readonly topics: () => Pick<RunResult, 'topics' | 'manual'>
    /** Makes the shape of the result when the statements are compiled. */
    readonly shapeOf: (
        page: PagePlan,
        groups: GroupPagePlan & Pick<GroupedShape, 'layout'>
    ) => GroupedShape
}

export interface GroupedPage {
    readonly entries: readonly Entry[]
    readonly shape: GroupedShape
    readonly totals: readonly RawRow[]
    readonly page: { size: number; next?: string } | null
    /** The places with an amount that is blank for its currencies. */
    readonly conditions: readonly string[]
}

/** The values of the run that the labels of the opening rows name. */
export async function readOpenings(facts: RunFacts): Promise<Map<number, OpeningValue>> {
    const formulas = facts.plan.groups.flatMap(({ group, at }, i) => {
        const { labelValue: node, labelBucket: bucket } = group.opening ?? {}
        return node ? [{ level: i + 1, node, bucket, at: `${at}.opening.labelValue` }] : []
    })
    const values = await readRunValues(formulas, facts)
    const openings = new Map<number, OpeningValue>()
    for (const [i, { level, bucket }] of formulas.entries()) {
        const value = values[i]
        const shown = value && shownValue(value)
        if (shown) openings.set(level, { ...shown, type: bucket ?? shown.type })
    }
    return openings
}

export const isTotal = (row: RawRow) => row[LEVEL] === 0
const isCounted = ({ row }: Entry) => row.kind !== 'total'

class Grouped {
    readonly #depth: number
    #currencies = 0
    #wholes: PageInput['wholes']

    constructor(readonly input: GroupedInput) {
        this.#depth = input.facts.plan.groups.length
    }

    #rows() {
        const { facts } = this.input
        return new ReportRows(facts.plan, facts.tables, facts)
    }

    #print(levels: GroupPagePlan['levels']) {
        const { facts, expansion, viewSort } = this.input
        const { groups, sort, detail } = facts.plan.spec
        const view = viewSort.map(({ column, isDescending }) => [column.column.id, isDescending])
        return printOf(levels, [groups, sort, detail?.label, view, expansion.text])
    }

    #compileGroups(isEmpty: boolean) {
        const { expansion, limit, cursor, drills } = this.input
        return withFacts(() =>
            compileGroups(this.#rows(), {
                expansion,
                drills: drills?.open,
                limit,
                isEmpty,
                readCursor: (levels, currencies) =>
                    cursor === undefined
                        ? undefined
                        : readGroupCursor(cursor, this.#print(levels), levels, currencies),
            })
        )
    }

    /** The groups of the page and the totals. With no row at all, the sources tell the currency of the total. */
    async #readGroups() {
        const { facts } = this.input
        const groups = await this.#compileGroups(false)
        const rows = await facts.all<RawRow>(groups.statement)
        if (rows.some(isTotal)) return { groups, rows }
        const empty = await this.#compileGroups(true)
        return { groups: empty, rows: await facts.all<RawRow>(empty.statement) }
    }

    async run(): Promise<GroupedPage> {
        const { viewSort, limit, shapeOf, refuseOver, topics, cursor: hasCursor } = this.input
        const { groups, rows } = await this.#readGroups()
        this.#currencies = groups.currencies.length
        const totals = rows.filter(isTotal)
        this.#wholes = wholesOf(groups.wholes, this.#currencies, totals)
        const { cursor } = groups
        const nothing = { leaves: [], after: new Map() }
        const plan = await withFacts(() =>
            compilePage(this.#rows(), { viewSort, limit, rows: nothing })
        )
        if (cursor?.detail) checkValues(plan, cursor.detail)
        for (const { values } of cursor?.held ?? []) checkValues(plan, values)
        const shape = shapeOf(plan, groups)
        const assembled = (details: readonly RawRow[], leaves: readonly GroupKey[]) =>
            withFacts(() => assemble(shape, { levels: rows, details, leaves }))

        const closed = await assembled([], [])
        const open = closed.filter(
            ({ row }) => row.kind === 'group' && row.expanded && row.level === this.#depth
        )
        if (refuseOver && hasCursor === undefined) {
            const inside = open.reduce((sum, { trail }) => sum + Number(trail.at(-1)?.cnt ?? 0), 0)
            if (closed.length + inside > refuseOver) {
                throw new PastRows(topics())
            }
        }
        const shown = await this.#shownBefore(cursor, rows, plan)
        const leaves = this.#reached(open, shown)
        const details = await this.#readDetails(leaves, shown)
        const entries = leaves.length > 0 ? await assembled(details, leaves) : closed
        const page = this.#cut(entries, { groups, plan, shown, hasDetails: open.length > 0 })
        const shownDetails = page.entries.flatMap(({ detail }) => (detail ? [detail] : []))
        return {
            shape,
            totals,
            conditions: [
                ...markedPlaces(groups.probes, totals),
                ...markedPlaces(plan.probes, shownDetails),
            ],
            ...page,
        }
    }

    /**
     * The open groups that the page can have rows of. A group that a page before had rows of can have few rows left, so it
     * does not count.
     */
    #reached(open: readonly Entry[], shown: readonly ShownGroup[]): GroupKey[] {
        const before = new Set(shown.map(({ key }) => keyText(key)))
        const leaves: GroupKey[] = []
        let found = 0
        for (const { trail } of open) {
            const count = Number(trail.at(-1)?.cnt ?? 0)
            const group = trail.at(-1)
            if (count === 0 || !group) continue
            const key = this.#keyOf(group)
            leaves.push(key)
            if (!before.has(keyText(key))) found += count
            if (found > this.input.limit) break
        }
        return leaves
    }

    /**
     * The groups whose first rows a page before had. When such a group is at another place now, a value that its rows share
     * has changed, and the cursor has the old one. Then the last row that the reader saw gives its values again.
     */
    async #shownBefore(cursor: GroupCursor | undefined, rows: readonly RawRow[], plan: PagePlan) {
        if (!cursor) return []
        const { key, held, detail } = cursor
        const own = detail ? [{ key, values: detail }] : []
        const isAround = rows.some(
            row =>
                row[LEVEL] === this.#depth &&
                row[PLACE] === PLACES.around &&
                keyText(this.#keyOf(row)) === keyText(key)
        )
        const moved = isAround ? held : [...held, ...own]
        const ids = moved.map(({ values }) => String(values.at(-1)))
        const now = new Map<string, RawRow>()
        if (ids.length > 0) {
            const { facts, viewSort } = this.input
            const page = await withFacts(() =>
                compilePage(this.#rows(), { viewSort, limit: ids.length, rows: { ids } })
            )
            for (const row of await facts.all<RawRow>(page.statement)) {
                now.set(String(row[ROW_ID]), row)
            }
        }
        const current = moved.map((group): ShownGroup => {
            const row = now.get(String(group.values.at(-1)))
            const isSame = row && keyText(this.#keyOf(row)) === keyText(group.key)
            return isSame ? { key: group.key, values: keyValuesOf(plan.keys, row) } : group
        })
        return isAround ? [...current, ...own] : current
    }

    #keyOf(row: RawRow) {
        return groupKeyOf(row, this.#depth, this.#currencies)
    }

    async #readDetails(leaves: readonly GroupKey[], shown: readonly ShownGroup[]) {
        if (leaves.length === 0) return []
        const { facts, viewSort, limit } = this.input
        const places = new Map(leaves.map((key, i) => [keyText(key), i]))
        const after = new Map<number, readonly KeyValue[]>()
        for (const { key, values } of shown) {
            const place = places.get(keyText(key))
            if (place !== undefined) after.set(place, values)
        }
        const page = await withFacts(() =>
            compilePage(this.#rows(), {
                viewSort,
                limit,
                rows: { leaves, after },
                wholes: this.#wholes,
            })
        )
        return facts.all<RawRow>(page.statement)
    }

    /** The rows of the page: a group row and its opening row stay together, and the totals are on each page. */
    #cut(
        entries: readonly Entry[],
        from: {
            groups: GroupPagePlan
            plan: PagePlan
            shown: readonly ShownGroup[]
            hasDetails: boolean
        }
    ): Pick<GroupedPage, 'entries' | 'page'> {
        const { limit } = this.input
        const { cursor } = from.groups
        const rows = entries.slice(startOf(entries, cursor))
        let [end, counted] = [0, 0]
        while (end < rows.length && counted < limit) {
            const { row } = rows[end] ?? {}
            const isPair = row?.kind === 'group' && rows[end + 1]?.row.kind === 'opening'
            const width = isPair ? 2 : 1
            const take = row?.kind === 'total' ? 0 : width
            if (counted + take > limit && counted > 0) break
            counted += take
            end += Math.max(take, 1)
        }
        const rest = rows.slice(end)
        const page = rows.slice(0, end)
        const shownRows = [...page, ...rest.filter(entry => !isCounted(entry))]
        const size = page.filter(({ detail }) => detail).length
        const last = page.findLastIndex(isCounted)
        const lastEntry = page[last]
        if (!lastEntry || !rest.some(isCounted)) {
            const isPlain = !cursor && !from.hasDetails
            return { entries: shownRows, page: isPlain ? null : { size } }
        }
        const held = heldAfter(entries, lastEntry, from.shown)
        return {
            entries: shownRows,
            page: { size, next: this.#cursorAfter(lastEntry, held, from) },
        }
    }

    #cursorAfter(
        { row, trail, detail }: Entry,
        held: readonly ShownGroup[],
        { groups, plan }: { groups: GroupPagePlan; plan: PagePlan }
    ) {
        const { levels, currencies } = groups
        const own = trail.at(-1)
        if (!own) throw new Error('the last row of the page is in no group')
        const isIn =
            detail !== undefined ||
            row.kind === 'opening' ||
            (row.kind === 'group' && row.expanded === true)
        return groupCursorText(this.#print(levels), {
            key: groupKeyOf(own, trail.length, currencies.length),
            path: trail.map((group, i) => keyValuesOf(levels[i + 1]?.order ?? [], group)),
            isIn,
            detail: detail && keyValuesOf(plan.keys, detail),
            held,
        })
    }
}

export function checkValues({ keys }: PagePlan, values: readonly KeyValue[]) {
    const isRight =
        values.length === keys.length && values.every((value, i) => isKeyValue(value, keys[i]))
    if (!isRight) throw badCursor()
}

/** The first row that no page before had. The totals of the currencies before the cursor were on a page before too. */
function startOf(entries: readonly Entry[], cursor: GroupCursor | undefined): number {
    if (!cursor) return 0
    const own = totalId(cursor.key.slice(cursor.path.length))
    const start = entries.findIndex(({ row }) => row.kind !== 'total' || row.id === own)
    if (start < 0) return entries.length
    return Math.max(start, entries.findLastIndex(({ isPast }) => isPast) + 1)
}

/** The groups that the page has not passed: they are after its last row now, or not among its rows. */
function heldAfter(entries: readonly Entry[], last: Entry, shown: readonly ShownGroup[]) {
    const end = entries.indexOf(last)
    const held = shown.filter(({ key }) => {
        const id = groupId(key)
        const own = entries.findIndex(({ row }) => row.id === id)
        const isPair = entries[own + 1]?.row.kind === 'opening'
        return own < 0 || (isPair ? own + 1 : own) >= end
    })
    return held.slice(-MOST_HELD)
}

export const readGrouped = (input: GroupedInput): Promise<GroupedPage> => new Grouped(input).run()
