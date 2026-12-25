import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import { type CellPlan, NEXT } from '@tinycld/core/server/internal/reports/engine/compile/flat'
import {
    compileNest,
    type NestLimits,
    PARENT,
    SIZE,
} from '@tinycld/core/server/internal/reports/engine/compile/nest'
import { ROW_ID } from '@tinycld/core/server/internal/reports/engine/compile/select'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import {
    detailCells,
    isShown,
    labelOfCell,
    type RawRow,
    type Shape,
} from '@tinycld/core/server/internal/reports/engine/run/result'
import type { Notice, ResultRow } from '@tinycld/core/shared/internal/reports/types'

/** The child rows of each level by the id that they link back to. */
export interface ChildRows {
    readonly levels: readonly ReadonlyMap<string, readonly RawRow[]>[]
    readonly notices: readonly Notice[]
}

export const NO_CHILDREN: ChildRows = { levels: [], notices: [] }

/** The cells of the child rows of each level. */
export const childCells = (facts: RunFacts): (readonly CellPlan[])[] =>
    facts.plan.nest.map((_, level) => compileNest(facts, level, [], { cap: 1 }).cells)

const idsOf = (rows: readonly RawRow[], name: string) => [
    ...new Set(rows.flatMap(row => (row[name] ? [String(row[name])] : []))),
]

/** The child rows of the detail rows of one page: the limits are for each level. */
export async function readChildren(
    facts: RunFacts,
    details: readonly RawRow[],
    limits: NestLimits
): Promise<ChildRows> {
    const { cap, mostBytes = Number.POSITIVE_INFINITY } = limits
    const levels: Map<string, RawRow[]>[] = []
    let isCut = false
    let parents = idsOf(details, NEXT)
    for (const level of facts.plan.nest.keys()) {
        if (parents.length === 0) break
        const { statement } = await withFacts(() => compileNest(facts, level, parents, limits))
        const found = await facts.all<RawRow>(statement)
        const rows = found.slice(0, cap)
        if (found.length > cap || Number(found.at(-1)?.[SIZE] ?? 0) > mostBytes) isCut = true
        levels.push(Map.groupBy(rows, row => String(row[PARENT])))
        parents = idsOf(rows, NEXT)
    }
    const message = `The report shows the first ${cap} child rows.`
    return { levels, notices: isCut ? [{ code: 'nestCap', message, count: cap }] : [] }
}

/** The rows under a detail row, each one with those under it. */
export function childrenOf(
    shape: Shape,
    children: ChildRows,
    parent: { row: ResultRow; origin: RawRow },
    level = 0
): ResultRow[] {
    const { row: above, origin } = parent
    const all = shape.children?.[level] ?? []
    const [first] = all
    const key = origin[NEXT] ?? null
    if (!first || key === null) return []
    return (children.levels[level]?.get(String(key)) ?? []).flatMap(child => {
        const cells = detailCells(shape, child, all.filter(isShown(shape)))
        const { section } = above
        const row: ResultRow = {
            id: `${above.id}/${child[ROW_ID]}`,
            kind: 'detail',
            depth: above.depth + 1,
            ...labelOfCell(shape, first, child, cells),
            ...(section && { section }),
            parent: above.id,
            cells,
        }
        return [row, ...childrenOf(shape, children, { row, origin: child }, level + 1)]
    })
}
