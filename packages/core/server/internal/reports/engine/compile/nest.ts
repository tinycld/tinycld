import type { Facts } from '@tinycld/core/server/internal/reports/engine/compile/facts'
import {
    type CellPlan,
    cellPlanOf,
    NEXT,
    sortValues,
} from '@tinycld/core/server/internal/reports/engine/compile/flat'
import { readPath, Scope } from '@tinycld/core/server/internal/reports/engine/compile/place'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import { ROW_ID, Select } from '@tinycld/core/server/internal/reports/engine/compile/select'
import type { SqlValue } from '@tinycld/core/server/internal/reports/engine/compile/value'
import type { SourceTable } from '@tinycld/core/server/internal/reports/engine/sources/build'
import {
    alias,
    type Expression,
    type Statement,
    sql,
    statement,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import { checkerOf } from '@tinycld/core/shared/internal/reports/definition/check'
import { hasPath } from '@tinycld/core/shared/internal/reports/definition/checker'
import type { ColumnPlan, Plan } from '@tinycld/core/shared/internal/reports/definition/plan'

// The child rows: one statement for each level reads the records that link back to the rows of the level above.

/** The name of the id of the row above. */
export const PARENT = 'par'

/** The run that the child rows are of. */
interface RunOfNest extends Facts {
    readonly plan: Plan
    readonly tables: ReadonlyMap<string, SourceTable>
}

export interface NestLimits {
    readonly cap: number
    /** For a caller with little memory: the rows can have long texts. */
    readonly mostBytes?: number
}

export interface NestPlan {
    readonly cells: readonly CellPlan[]
    readonly statement: Statement
}

function columnValue(
    rows: RowSet,
    { column, path }: ColumnPlan,
    level: number,
    links: number
): SqlValue {
    if (!path) throw new Error('a column of child rows has a path')
    const own = { ...path, hops: path.hops.slice(links) }
    const value = readPath(rows, own, { place: `child ${level}` })
    const { label } = value
    const { labelField } = column
    return labelField && label ? { ...value, label: () => label(labelField) } : value
}

/** The name of the size of a row and those before it, in bytes of JSON. */
export const SIZE = 'size'
const PLACE = 'place'

/** These rows, up to the first one that passes `mostBytes` with those before it. */
function sized(rows: Expression, names: readonly string[], mostBytes: number): Expression {
    const own = names.reduce(
        (sum, name) => sql`${sum} + octet_length(json_quote(${alias(name)}))`,
        sql`0`
    )
    const added = sql`SELECT *, sum(${own}) OVER (ORDER BY ${alias(PLACE)} ROWS UNBOUNDED PRECEDING) AS ${alias(SIZE)} FROM (${rows})`
    return sql`SELECT * FROM (${added}) WHERE ${alias(SIZE)} - (${own}) <= ${mostBytes} ORDER BY ${alias(PLACE)}`
}

/**
 * The child rows of these parents: up to `cap`, and one more when there are others. The first parents keep theirs. With
 * `mostBytes`, only the last row can pass that size.
 */
export function compileNest(
    facts: RunOfNest,
    level: number,
    parents: readonly string[],
    { cap, mostBytes }: NestLimits
): NestPlan {
    const { plan, tables } = facts
    const { hops, columns } = plan.nest[level] ?? { hops: [], columns: [] }
    const { link, to } = hops.at(-1) ?? {}
    if (!link?.backField || !to) throw new Error('child rows are at the end of a link')
    const scope = new Scope(checkerOf(plan), tables, facts)
    const above = { name: scope.names.next('s'), ids: alias('pid'), values: parents }
    const rows = scope.addRows(to.key, { ...above, backField: link.backField })
    const id = sql`${rows.id([])}`
    const select = new Select()
    select.add(ROW_ID, id)
    const parent = sql`${rows.parentId ?? null}`
    select.add(PARENT, parent)
    const sorts: Expression[] = []
    const cells = columns.filter(hasPath).map(column => {
        const value = columnValue(rows, column, level, hops.length)
        for (const { fragment } of sortValues(value)) {
            sorts.push(sql`(${fragment} IS NULL)`, fragment)
        }
        return cellPlanOf(select, column, plan.columns.indexOf(column), value)
    })
    const next = plan.nest[level + 1]
    if (next) select.add(NEXT, sql`${rows.id(next.hops.slice(hops.length, -1))}`)
    const list = sql`SELECT value AS ${above.ids} FROM json_each(${JSON.stringify(parents)})`
    const read = () => {
        if (mostBytes === undefined) {
            const order = [sql`${alias(PARENT)}`, ...sorts, sql`${alias(ROW_ID)}`]
            return sql`SELECT ${select.list} FROM ${rows.name} ORDER BY ${sql.join(order, ', ')} LIMIT ${cap + 1}`
        }
        const { names } = select
        // A window does not know the names of the columns beside it
        const order = sql.join([parent, ...sorts, id], ', ')
        select.add(PLACE, sql`row_number() OVER (ORDER BY ${order})`)
        const first = sql`SELECT ${select.list} FROM ${rows.name} ORDER BY ${alias(PLACE)} LIMIT ${cap + 1}`
        return sized(first, names, mostBytes)
    }
    return {
        cells,
        statement: statement(scope.sources(), read(), [{ name: above.name, select: list }]),
    }
}
