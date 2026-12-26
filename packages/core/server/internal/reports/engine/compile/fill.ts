import {
    type ColumnBound,
    hasTextsOf,
} from '@tinycld/core/server/internal/reports/engine/compile/bounds'
import {
    keyName,
    levelNames,
    listOf,
} from '@tinycld/core/server/internal/reports/engine/compile/keys'
import type { Levels } from '@tinycld/core/server/internal/reports/engine/compile/levels'
import { RowPlace, readPath } from '@tinycld/core/server/internal/reports/engine/compile/place'
import { recordValue } from '@tinycld/core/server/internal/reports/engine/compile/report'
import type { RowSet } from '@tinycld/core/server/internal/reports/engine/compile/rows'
import {
    type SqlValue,
    withBlank,
} from '@tinycld/core/server/internal/reports/engine/compile/value'
import {
    alias,
    type Expression,
    type Name,
    type Step,
    sql,
} from '@tinycld/core/server/internal/reports/engine/sql/fragment'
import {
    evaluate,
    isAggregate,
    isRunning,
} from '@tinycld/core/shared/internal/reports/definition/context'
import type { GroupPlan, Plan } from '@tinycld/core/shared/internal/reports/definition/plan'
import type { SpecHop, SpecNode } from '@tinycld/core/shared/internal/reports/definition/schema'
import type { SourceDefinition } from '@tinycld/core/shared/internal/reports/definition/sources'

// A group with a `fill` also has the records of its link that no row of the report names: each of them under each open group
// above it, and in each currency of the report.

interface Fill {
    readonly level: number
    readonly rows: RowSet
    readonly where?: Expression
    readonly bounds?: readonly ColumnBound[]
    /** The keys of the groups above as values of the record itself. */
    readonly parents?: readonly Expression[]
}

/** The groups that a level adds to those of the rows. */
export interface FilledKeys {
    readonly name: Name
    readonly steps: readonly Step[]
}

/** Rows of the level below can be missing, so the level above counts those that show. */
export const hidesRows = ({ groups }: Plan, level: number) => {
    const { having, blank, hideEmpty } = groups[level - 1]?.group ?? {}
    return Boolean(having || blank === 'skip' || hideEmpty)
}

/** Only a link from the rows to one record: the groups above can be formulas on that record. */
function linkOf({ column }: GroupPlan): SpecHop[] | undefined {
    const { path } = column.column
    return path?.length && path.every(hop => hop.link && !hop.mode) ? path : undefined
}

/** A formula of the rows as one of the record at the end of `link`, or null when it reads more than the record. */
function onRecord(plan: Plan, node: SpecNode, link: readonly SpecHop[]): SpecNode | null {
    const { op = '', record, link: exists, outer, where, args = [] } = node
    if (record || exists || outer || where || op === 'lookup') return null
    if (isAggregate(node) || isRunning(node)) return null
    if (node.col) {
        const bound = plan.byId.get(node.col)
        if (!bound || bound.column.aggregate || bound.nest > 0) return null
        const { path, formula } = bound.column
        const own = path ? { path } : formula
        return own ? onRecord(plan, own, link) : null
    }
    if (node.path) {
        const isOfRecord =
            node.path.length > link.length &&
            link.every(({ link: key }, i) => node.path?.[i]?.link === key) &&
            node.path.every(hop => !hop.mode)
        return isOfRecord ? { ...node, path: node.path.slice(link.length) } : null
    }
    const parts = args.map(arg => onRecord(plan, arg, link))
    if (parts.includes(null)) return null
    return node.args ? { ...node, args: parts.filter(part => part !== null) } : node
}

export class Fills {
    readonly #fills = new Map<number, Fill>()
    /** The first level with a `fill`, when its records name their own parents. */
    readonly #own?: Fill
    #ownStep?: Step

    constructor(readonly all: Levels) {
        const { groups } = all.plan
        const first = groups.findIndex(({ group }) => group.fill)
        for (const [i, group] of groups.entries()) {
            if (group.group.fill) this.#fills.set(i + 1, this.#compile(group, i, i === first))
        }
        const own = this.#fills.get(first + 1)
        if (own?.parents) this.#own = own
    }

    /** A total can tell in which currency it is. */
    get hasCurrencies() {
        const { isEmpty } = this.all.input
        return !isEmpty || this.all.keys.currencies.every((_, i) => this.all.emptyCurrency(i))
    }

    /** A `fill` reads all records of this level. */
    readsAll(level: number) {
        return this.#fills.has(level)
    }

    /** The bounds of a `fill` that the keys of the rows are inside too, because the filter of the report has the same ids. */
    keyBounds(level: number): readonly ColumnBound[] {
        const { keys, rows } = this.all
        const { stored } = keys.groups[level - 1] ?? {}
        if (!stored) return []
        const ofKey = rows.rows.bounds.filter(
            ({ key, isLink }) => key === stored.key && isLink === stored.isLink
        )
        return (this.#fills.get(level)?.bounds ?? []).filter(
            bound => bound.key === 'id' && ofKey.some(one => hasTextsOf(bound, one))
        )
    }

    /** The groups of this level can have no row of the report. */
    adds(level: number) {
        return this.#fills.has(level) || (this.#own !== undefined && level < this.#own.level)
    }

    /**
     * The keys of the groups above the record, when each is a formula on the record alone: then a record with no row still
     * shows under its own parents, and not under each group above.
     */
    #parentNodes(group: GroupPlan, index: number): SpecNode[] | undefined {
        const { plan, keys } = this.all
        const link = linkOf(group)
        if (!link || index === 0) return
        const nodes = plan.groups.slice(0, index).map(({ group: above, column }, i) => {
            const key = keys.groups[i]
            if (above.bucket || key?.isShownText || key?.type === 'money') return null
            return onRecord(plan, { col: column.column.id }, link)
        })
        return nodes.includes(null) ? undefined : nodes.filter(node => node !== null)
    }

    #compile(group: GroupPlan, index: number, isFirst: boolean): Fill {
        const { rows, plan, keys } = this.all
        const target = keys.groups[index]?.target
        if (!target) throw new Error('only a group of records has a fill')
        const records = rows.addRows(target.key)
        records.id([])
        const nodes = isFirst ? this.#parentNodes(group, index) : undefined
        const place = new RowPlace(rows, records, target, false)
        const parents = nodes?.map((node, i) => {
            const above = plan.groups[i]
            const value = evaluate<SqlValue>(place, node, `${above?.at}.col`)
            const { fragment: key } = withBlank(value)
            return above?.group.blank === 'skip' ? sql`NULLIF(${key}, '')` : key
        })
        const fill = { level: index + 1, rows: records, parents }
        const where = group.group.fill?.where
        if (!where) return fill
        const inFill = new FillPlace(this.all, records, target, index, parents)
        const condition = evaluate<SqlValue>(inFill, where, `${group.at}.fill.where`)
        if (condition.isUnset) return fill
        const { isUnknown, fragment, bounds = [] } = condition
        for (const bound of bounds) records.bound(bound)
        if (isUnknown) inFill.probe(`${group.at}.fill.where`, isUnknown)
        return { ...fill, where: fragment, bounds }
    }

    /**
     * A closed group reads its rows below too: to add their cells, or to know if one of them shows. Then it needs all its
     * records.
     */
    get #isReadClosed() {
        const { columns, groups } = this.all.plan
        const last = Math.max(...this.#fills.keys())
        return (
            columns.some(({ column }) => column.total === 'rows') ||
            groups.some((_, i) => i > 0 && i < last && hidesRows(this.all.plan, i + 1))
        )
    }

    #isOpen(level: number): Expression {
        if (this.#isReadClosed) return sql`1`
        return this.all.input.expansion.canShowUnder(level, this.all.currencies)
    }

    #records({ level, rows, where, parents }: Fill): Step {
        const { all } = this
        const above = parents ? 0 : level - 1
        const names = all.names(above)
        const own = (parents ?? []).map((key, i) => sql`${key} AS ${alias(keyName(i))}`)
        const list = [
            ...names.map(name => sql`${alias(name)}`),
            ...own,
            sql`${rows.id([])} AS ${alias(keyName(level - 1))}`,
        ]
        const tests = [where ?? sql`1`]
        if (!parents) tests.push(this.#isOpen(level - 1))
        else if (!this.hasCurrencies) tests.push(sql`0`)
        // The groups above are the outer loop: their rows are few, and the other order would read them for each record
        const from = sql`${all.level(above).groupsName} CROSS JOIN ${rows.name}`
        const select = sql`SELECT ${sql.join(list, ', ')} FROM ${from} WHERE ${sql.join(tests, ' AND ')}`
        return { name: all.rows.names.next('s'), select }
    }

    /** All groups that the fill gives to a level, also those that the rows have. */
    keys(level: number): FilledKeys | undefined {
        const own = this.#own
        if (!own || level > own.level) {
            const fill = this.#fills.get(level)
            const step = fill && this.#records(fill)
            return step && { name: step.name, steps: [step] }
        }
        if (level === 0) return
        const isFirst = !this.#ownStep
        const records = this.#ownStep ?? this.#records(own)
        this.#ownStep = records
        const name = this.all.rows.names.next('s')
        const list = listOf(levelNames(level, this.all.currencies))
        const select = sql`SELECT ${list} FROM ${records.name} WHERE ${this.#isOpen(level - 1)}`
        return { name, steps: [...(isFirst ? [records] : []), { name, select }] }
    }
}

/** The value of a record, with each part of it in the subquery that `read` makes. */
function ofRecord(value: SqlValue, read: (part: Expression) => Expression): SqlValue {
    const { code, label } = value
    return {
        ...value,
        stored: undefined,
        fragment: read(value.fragment),
        code: code && 'id' in code ? { ...code, fragment: read(code.fragment) } : code,
        ...(label && { label: (chosen?: string) => ofRecord(label(chosen), read) }),
    }
}

/** The records of a fill. It knows the keys of the groups above. */
class FillPlace extends RowPlace {
    constructor(
        readonly all: Levels,
        rows: RowSet,
        source: SourceDefinition,
        readonly index: number,
        readonly parents: readonly Expression[] | undefined
    ) {
        super(all.rows, rows, source, true)
    }

    override column(id: string, at: string): SqlValue {
        const above = this.all.plan.groups.slice(0, this.index)
        const i = above.findIndex(({ column }) => column.column.id === id)
        if (i < 0) return super.column(id, at)
        const key = this.all.key(i)
        return { ...key, fragment: this.parents?.[i] ?? key.fragment }
    }

    override record(group: string, path: readonly SpecHop[], at: string): SqlValue {
        const { all, parents } = this
        const { index, path: bound } = this.checker.recordPath(group, path, at)
        const key = this.parents?.[index] ?? all.key(index).fragment
        // The keys that the records of the fill name are no groups yet: the groups come from this fill
        const records = parents ? all.rows.addRows(bound.source.key) : all.records(index)
        const id = records.parentId ?? records.id([])
        const read = (part: Expression) =>
            sql`(SELECT ${part} FROM ${records.name} WHERE ${id} IS +${key})`
        return recordValue(ofRecord(readPath(records, bound), read), group, path)
    }

    /** The mark is over all records under all groups above. */
    override probe(at: string, mark: Expression): boolean {
        const { all, index, parents, rows } = this
        const above = all.level(parents ? 0 : index).groupsName
        all.addMark(at, sql`(SELECT max(${mark}) FROM ${above} CROSS JOIN ${rows.name})`)
        return true
    }
}
