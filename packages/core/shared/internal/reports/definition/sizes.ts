import type { Binding } from './binding'
import type { Plan } from './plan'
import type { SpecNode } from './schema'
import { formulasOf } from './walk'

export const MOST_LEVELS = 32
export const MOST_NODES = 1000

interface Size {
    nodes: number
    levels: number
}

/** The size of a formula with the columns that it reads in their place, as the engine compiles it. */
function sizes(plan: Plan) {
    const known = new Map<string, Size>()
    const open = new Set<string>()
    const ofColumn = (id: string, formula: SpecNode | undefined): Size => {
        const size = known.get(id)
        if (size) return size
        // The checks of the types refuse a column that reads itself
        if (!formula || open.has(id)) return { nodes: 1, levels: 0 }
        open.add(id)
        const found = ofNode(formula)
        open.delete(id)
        known.set(id, found)
        return found
    }
    const ofNode = (node: SpecNode): Size => {
        const column = node.col ? plan.byId.get(node.col)?.column : undefined
        if (column) return ofColumn(column.id, column.formula)
        const size = { nodes: 1, levels: 0 }
        for (const part of [...(node.args ?? []), node.where, plan.lookups.get(node)]) {
            if (!part) continue
            const { nodes, levels } = ofNode(part)
            // Columns that read each other twice double the count each time, so it stops above the limit
            size.nodes = Math.min(size.nodes + nodes, MOST_NODES + 1)
            size.levels = Math.max(size.levels, levels + 1)
        }
        return size
    }
    return ofNode
}

export function checkSizes({ plan, problems }: Binding) {
    const sizeOf = sizes(plan)
    for (const { node, at, part } of formulasOf(plan.spec)) {
        const { nodes, levels } = sizeOf(node)
        if (nodes <= MOST_NODES && levels <= MOST_LEVELS) continue
        problems.bad(
            part === 'column' ? at.replace(/\.formula$/, '') : at,
            'with the columns that it reads, a formula has at most 32 levels and 1000 nodes'
        )
    }
}
