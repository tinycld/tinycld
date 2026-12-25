import {
    type GroupKey,
    keyText,
} from '@tinycld/core/server/internal/reports/engine/compile/expansion'
import { withFacts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    type GroupPagePlan,
    groupKeyOf,
    LEVEL,
} from '@tinycld/core/server/internal/reports/engine/compile/group-page'
import { currencyName } from '@tinycld/core/server/internal/reports/engine/compile/keys'
import {
    BLOCK,
    type ComputedPlan,
    compileLayout,
    layoutParts,
} from '@tinycld/core/server/internal/reports/engine/compile/layout'
import type {
    LevelCell,
    PivotCell,
} from '@tinycld/core/server/internal/reports/engine/compile/levels'
import type { RunFacts } from '@tinycld/core/server/internal/reports/engine/run/facts'
import { markedPlaces } from '@tinycld/core/server/internal/reports/engine/run/notices'
import type { RawRow } from '@tinycld/core/server/internal/reports/engine/run/result'
import { sectionValue } from '@tinycld/core/shared/internal/reports/definition/bind-layout'

/** The computed rows of a layout with their values. */
export interface LayoutRows {
    /** By the id of the row. */
    readonly plans: ReadonlyMap<string, ComputedPlan>
    /** One row for each currency of the totals, with the cells of all computed rows. */
    readonly blocks: ReadonlyMap<string, RawRow>
    readonly conditions: readonly string[]
}

/** The key of the group that a section shows, in the currencies of `total`. */
export const sectionKeyOf = (key: unknown, total: RawRow, currencies: number): GroupKey => [
    sectionValue(key) ?? null,
    ...groupKeyOf(total, 0, currencies),
]

/** `found`: the rows of the total and of the first group, also those that the report has no place for. */
export async function readLayout(
    facts: RunFacts,
    { levels, currencies }: GroupPagePlan,
    found: readonly RawRow[]
): Promise<LayoutRows | undefined> {
    const { plan } = facts
    const { layout } = plan.spec
    const [, level] = levels
    if (!layout || !level) return
    const count = currencies.length
    const totals = found.filter(row => Number(row[LEVEL]) === 0)
    const groups = new Map(
        found
            .filter(row => Number(row[LEVEL]) === 1)
            .map(row => [keyText(groupKeyOf(row, 1, count)), row])
    )
    const keys = new Map(layout.flatMap(({ section, key }) => (section ? [[section, key]] : [])))
    const valuesOf = (given: readonly { section: string; name: string }[]) =>
        totals.map(total => {
            const rows = new Map(
                [...keys].map(([section, key]) => [
                    section,
                    groups.get(keyText(sectionKeyOf(key, total, count))),
                ])
            )
            const own = given.map(({ section, name }) => rows.get(section)?.[name] ?? null)
            return [...groupKeyOf(total, 0, count), ...own]
        })

    const parts = new Map<string, { cells: LevelCell[]; rest: LevelCell[]; pivot: PivotCell[] }>()
    const names = currencies.map((_, i) => currencyName(i))
    const codesOf = (total: RawRow) =>
        Object.fromEntries(names.map(name => [name, total[name] ?? null]))
    const blocks = totals.map(codesOf)
    const conditions: string[] = []
    for (const columns of layoutParts(plan, level.pivot.length)) {
        const compiled = await withFacts(() =>
            compileLayout(facts, { level, currencies, columns, valuesOf })
        )
        const rows = await facts.all<RawRow>(compiled.statement)
        for (const row of rows) Object.assign(blocks[Number(row[BLOCK])] ?? {}, row)
        conditions.push(...markedPlaces(compiled.probes, rows))
        for (const [id, { cells, rest, pivot }] of compiled.rows) {
            const all = parts.get(id) ?? { cells: [], rest: [], pivot: [] }
            all.cells.push(...cells)
            all.rest.push(...rest)
            // The places of the columns of the pivot stay
            Object.assign(all.pivot, pivot)
            parts.set(id, all)
        }
    }
    return {
        plans: parts,
        blocks: new Map(blocks.map(row => [keyText(groupKeyOf(row, 0, count)), row])),
        conditions,
    }
}
