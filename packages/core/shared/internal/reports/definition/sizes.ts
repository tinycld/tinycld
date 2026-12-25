import type { Binding } from './binding'
import { isAggregate } from './context'
import { type ColumnPlan, formulaAt, isGroupColumn, type Plan } from './plan'
import type { SpecNode } from './schema'
import { type Formula, formulasOf } from './walk'

const MOST_LEVELS = 32
const MOST_NODES = 1000

/** A formula reads the values of the columns on one row, or their cells on a group row. */
type Place = 'row' | 'cell'

interface Size {
    nodes: number
    levels: number
    /** The length of the longest chain of columns with a formula that it reads. */
    columns: number
}

const SINGLE: Size = { nodes: 1, levels: 0, columns: 0 }

interface Part {
    node: SpecNode
    at: string
    place: Place
}

interface ColumnRead {
    column: ColumnPlan
    at: string
    place: Place
}

/** The formulas behind the value of a column. A rollup must have the type of its column, so its cell needs both. */
function partsOf(plan: Plan, bound: ColumnPlan, place: Place): Part[] {
    const { column, at, totalsRows } = bound
    const { formula, rollup, aggregate, total } = column
    const own: Part[] = formula ? [{ node: formula, at: formulaAt(bound), place: 'row' }] : []
    if (place === 'row') return own
    if (rollup) return [...own, { node: rollup, at: `${at}.rollup`, place: 'cell' }]
    const addsRows = total === 'rows' && !(totalsRows && plan.groups.length > 0)
    if (!formula || aggregate || addsRows || isGroupColumn(plan, bound)) return own
    return [...own, { node: formula, at: formulaAt(bound), place: 'cell' }]
}

/** The columns that a formula names, in the order in which the checks of the types read them. */
function columnsIn(plan: Plan, part: Part, found: ColumnRead[] = []): ColumnRead[] {
    const { node, at, place } = part
    const column = node.col ? plan.byId.get(node.col) : undefined
    if (column) found.push({ column, at, place })
    // A total reads the rows
    const inside = isAggregate(node) ? 'row' : place
    for (const [i, arg] of (node.args ?? []).entries()) {
        columnsIn(plan, { node: arg, at: `${at}.args.${i}`, place: inside }, found)
    }
    const read = plan.lookups.get(node)
    if (read) columnsIn(plan, { node: read, at: `${at}.value`, place }, found)
    // In a lookup, also the condition of an `exists` reads the columns of the report
    if (node.where) columnsIn(plan, { node: node.where, at: `${at}.where`, place }, found)
    return found
}

/** A formula in the cell of a column totals the rows of the group itself, or reads a column that does. */
function hasTotal(plan: Plan, node: SpecNode): boolean {
    // A lookup reads the rows of another source: one value for each row, not a total of these rows
    if (node.op === 'lookup') return false
    const read = node.col ? plan.byId.get(node.col) : undefined
    if (isAggregate(node) || read?.column.total === 'rows' || read?.totalsRows) return true
    return (node.args ?? []).some(arg => hasTotal(plan, arg))
}

/** The cell of the column on a group is a figure over the rows of the group, so with no row it is 0. */
export const hasRowTotal = (plan: Plan, { column, totalsRows }: ColumnPlan): boolean =>
    column.total === 'rows' ||
    totalsRows ||
    (column.rollup !== undefined && hasTotal(plan, column.rollup))

/**
 * The size of each column with the columns that it reads in their place. A column is measured after all that it reads, with
 * a list of its own, so a long chain of columns does not use the stack: the later checks go down such a chain by recursion,
 * and here it is refused before them.
 */
class Sizes {
    readonly #known = new Map<string, Size>()
    readonly #open = new Set<string>()

    constructor(readonly binding: Binding) {
        // `partsOf` needs `totalsRows` of all columns, which the first pass finds
        for (const place of ['row', 'cell'] as const) {
            for (const column of binding.plan.columns) this.#measure(column, place)
        }
    }

    #measure(column: ColumnPlan, place: Place) {
        const { plan, problems } = this.binding
        const start = (bound: ColumnPlan, at: Place) => {
            const key = `${at}:${bound.column.id}`
            const parts = partsOf(plan, bound, at)
            const reads = parts.flatMap(part => columnsIn(plan, part))
            this.#open.add(key)
            return { key, bound, parts, reads: reads.values() }
        }
        if (this.#known.has(`${place}:${column.column.id}`)) return
        const waiting = [start(column, place)]
        for (let last = waiting.at(-1); last; last = waiting.at(-1)) {
            const { value: next } = last.reads.next()
            if (!next) {
                waiting.pop()
                this.#open.delete(last.key)
                this.#known.set(last.key, this.#ofParts(last.parts))
                const { aggregate, formula } = last.bound.column
                last.bound.totalsRows =
                    Boolean(aggregate) || (formula !== undefined && hasTotal(plan, formula))
                continue
            }
            const { id, rollup } = next.column.column
            const key = `${next.place}:${id}`
            if (this.#open.has(key)) {
                const isRollup = rollup !== undefined && next.place === 'cell'
                const at = isRollup ? `${next.column.at}.rollup` : next.at
                problems.bad(at, `the formula of "${id}" reads itself`)
            } else if (!this.#known.has(key)) waiting.push(start(next.column, next.place))
        }
    }

    #ofParts(parts: readonly Part[]): Size {
        if (parts.length === 0) return SINGLE
        const sizes = parts.map(({ node, place }) => this.of(node, place))
        return {
            nodes: Math.max(...sizes.map(size => size.nodes)),
            levels: Math.max(...sizes.map(size => size.levels)),
            columns: Math.max(...sizes.map(size => size.columns)) + 1,
        }
    }

    of(node: SpecNode, place: Place): Size {
        if (node.col) return this.#known.get(`${place}:${node.col}`) ?? SINGLE
        const size = { ...SINGLE }
        const inside = isAggregate(node) ? 'row' : place
        const add = (part: SpecNode | undefined, at: Place) => {
            if (!part) return
            const { nodes, levels, columns } = this.of(part, at)
            // Columns that read each other twice double the count each time, so it stops above the limit
            size.nodes = Math.min(size.nodes + nodes, MOST_NODES + 1)
            size.levels = Math.max(size.levels, levels + 1)
            size.columns = Math.max(size.columns, columns)
        }
        for (const arg of node.args ?? []) add(arg, inside)
        add(node.where, place)
        add(this.binding.plan.lookups.get(node), place)
        return size
    }
}

const ON_GROUPS: ReadonlySet<Formula['part']> = new Set([
    'rollup',
    'sort',
    'label',
    'condition',
    'opening',
    'drill',
])

const isDeep = ({ levels, columns }: Size) => levels > MOST_LEVELS || columns > MOST_LEVELS

/**
 * Refuses a formula that is too large with the columns that it reads. The nodes are those that the formula has on a row: a
 * rollup reads the finished cell of another column, so only its levels go on into the rollup of that column.
 */
export function checkSizes(binding: Binding) {
    const { plan, problems } = binding
    const sizes = new Sizes(binding)
    const columns = new Map(plan.columns.map(bound => [formulaAt(bound), bound]))
    for (const { node, at, part } of formulasOf(plan.spec)) {
        const bound = columns.get(at)
        const isOnGroups = bound
            ? partsOf(plan, bound, 'cell').some(one => one.node === node && one.place === 'cell')
            : ON_GROUPS.has(part)
        const size = sizes.of(node, 'row')
        const isTooDeep = isDeep(size) || (isOnGroups && isDeep(sizes.of(node, 'cell')))
        if (size.nodes <= MOST_NODES && !isTooDeep) continue
        problems.bad(
            part === 'column' ? at.replace(/\.formula$/, '') : at,
            `with the columns that it reads, a formula has at most ${MOST_LEVELS} levels and ${MOST_NODES} nodes, and it reads a chain of at most ${MOST_LEVELS} columns`
        )
    }
}
