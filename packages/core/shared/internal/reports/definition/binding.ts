import type { ColumnPlan, Plan } from './plan'
import type { Problems } from './problems'
import type { ParamDef, SpecNode } from './schema'
import { someNode } from './walk'

/** The params of each report that the packages ship, by its key. A drill opens one of these. */
export type ShippedReports = ReadonlyMap<string, readonly ParamDef[]>

/** What the checks of the parts of a definition share. */
export interface Binding {
    plan: Plan
    problems: Problems
    shipped: ShippedReports
}

/** The column that a part names, or a problem at that part. */
export function columnAt({ plan, problems }: Binding, id: string, at: string) {
    const column = plan.byId.get(id)
    if (!column) problems.missing(at, 'unknown_column', `the report has no column "${id}"`)
    return column
}

export const isPivotCell = ({ spec }: Plan, id: string) => spec.pivot?.cell === id

/** The level of a group, from 1, or 0 when there is no such group. */
export const levelOf = ({ spec }: Plan, group: string) =>
    (spec.groups ?? []).findIndex(({ id }) => id === group) + 1

export const groupAtLevel = ({ spec }: Plan, level: number) => spec.groups?.[level - 1]?.id ?? ''

/**
 * The first column that a formula reads, also through other columns, which has no total above a level below `above`. Each
 * column says in `blankReadLevel` if there is one behind it, so the search goes only to such a column.
 */
export function blankColumn(plan: Plan, node: SpecNode, above: number): ColumnPlan | undefined {
    const seen = new Set<ColumnPlan>()
    const find = (read: SpecNode | undefined): ColumnPlan | undefined => {
        if (!read) return
        const column = read.col ? plan.byId.get(read.col) : undefined
        if (column && column.blankReadLevel > above && !seen.has(column)) {
            seen.add(column)
            if (column.blankLevel > above) return column
            const found = find(column.column.formula) ?? find(column.column.rollup)
            if (found) return found
        }
        for (const part of [...(read.args ?? []), read.where]) {
            const found = find(part)
            if (found) return found
        }
    }
    return find(node)
}

/** Writes `blankReadLevel`: the highest level of a column and of all that it reads. */
export function findBlankReadLevels(plan: Plan) {
    const readers = new Map<ColumnPlan, Set<ColumnPlan>>()
    for (const reader of plan.columns) {
        for (const node of [reader.column.formula, reader.column.rollup]) {
            if (!node) continue
            someNode(node, ({ col }) => {
                const read = col ? plan.byId.get(col) : undefined
                if (read) readers.set(read, (readers.get(read) ?? new Set()).add(reader))
                return false
            })
        }
    }
    // From the highest level, so the first level that comes to a column is its own
    const done = new Set<ColumnPlan>()
    const highest = [...plan.columns].sort((a, b) => b.blankLevel - a.blankLevel)
    for (const column of highest) {
        const { blankLevel } = column
        if (blankLevel === 0) return
        const waiting = [column]
        for (let next = waiting.pop(); next; next = waiting.pop()) {
            if (done.has(next)) continue
            done.add(next)
            next.blankReadLevel = blankLevel
            waiting.push(...(readers.get(next) ?? []))
        }
    }
}
