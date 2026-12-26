import type { ReportSpec, SpecHop, SpecNode } from './schema'
import { fieldOf, linkOf, type SourceDefinition, type SourceMap } from './sources'
import { formulasOf, partOf } from './walk'

/** An old name of a field or a link, which the load replaced. */
export interface Alias {
    source: string
    from: string
    to: string
}

type Source = SourceDefinition | undefined

/** Writes the present name of each field and link that a package gave a new name. It changes `spec`. */
export function replaceAliases(
    spec: ReportSpec,
    sources: SourceMap,
    lookups: ReadonlyMap<SpecNode, SpecNode>
): Alias[] {
    const found: Alias[] = []
    const base = sources.get(spec.source)

    const present = (source: SourceDefinition, key: string) => {
        if (fieldOf(source, key) || linkOf(source, key)) return key
        const to = partOf(source.aliases, key)
        if (to === undefined) return key
        found.push({ source: source.key, from: key, to })
        return to
    }

    const path = (from: Source, steps: readonly SpecHop[] = []): Source => {
        let source = from
        for (const step of steps) {
            if (!source) return
            if (step.link) {
                step.link = present(source, step.link)
                source = sources.get(linkOf(source, step.link)?.target ?? '')
            }
            if (step.field && source) step.field = present(source, step.field)
        }
        return source
    }

    const labelled = (part: { path?: SpecHop[]; labelField?: string }) => {
        const target = path(base, part.path)
        if (target && part.labelField) part.labelField = present(target, part.labelField)
    }

    for (const column of spec.columns) labelled(column)
    if (spec.pivot) labelled(spec.pivot)
    const targets = groupTargets(spec, sources, lookups)

    // The parts that wait are in a list: a local function that calls itself holds the definition until the end of the call
    const waiting = formulasOf(spec).map(({ node, part, of = '' }) => {
        if (part === 'fill') return { source: targets.get(of), node }
        return { source: part === 'options' ? sources.get(of) : base, node }
    })
    for (let next = waiting.pop(); next; next = waiting.pop()) {
        const { source, node } = next
        path(base, node.outer)
        if (node.op === 'lookup') {
            const looked = sources.get(node.source ?? '')
            const read = lookups.get(node)
            if (read) waiting.push({ source: looked, node: read })
            if (node.where) waiting.push({ source: looked, node: node.where })
            continue
        }
        path(node.record ? targets.get(node.record) : source, node.path)
        for (const arg of node.args ?? []) waiting.push({ source, node: arg })
        const end = path(source, node.link)
        if (node.where) waiting.push({ source: end, node: node.where })
    }
    for (const { optionsFrom: from } of spec.params ?? []) {
        if (!from) continue
        const source = sources.get(from.source)
        for (const steps of [from.value, from.label, from.order, from.group]) path(source, steps)
        if (from.groupOrder?.by === 'path') path(source, from.groupOrder.path)
    }
    return found
}

/** The source of the record of each group, before the definition is checked. */
function groupTargets(
    spec: ReportSpec,
    sources: SourceMap,
    lookups: ReadonlyMap<SpecNode, SpecNode>
): Map<string, Source> {
    const base = sources.get(spec.source)
    const columns = new Map(spec.columns.map(column => [column.id, column]))
    const targets = new Map<string, Source>()

    const ofNode = (source: Source, node: SpecNode): Source => {
        if (node.record) return pathTarget(sources, targets.get(node.record), node.path ?? [])
        if (node.outer) return pathTarget(sources, base, node.outer)
        if (node.path) return pathTarget(sources, source, node.path)
    }
    // The first part with a target gives it. The parts that wait are in a list, not on the call stack: no check has looked
    // at the length of a chain of columns before this.
    const ofColumn = (id: string): Source => {
        const seen = new Set<string>()
        const waiting: { source: Source; node: SpecNode }[] = [{ source: base, node: { col: id } }]
        for (let next = waiting.pop(); next; next = waiting.pop()) {
            const { source, node } = next
            if (node.col && !node.record && !node.outer && !node.path) {
                const column = columns.get(node.col)
                if (!column || seen.has(column.id)) continue
                seen.add(column.id)
                const { path, formula } = column
                if (path) waiting.push({ source: base, node: { path } })
                else if (formula) waiting.push({ source: base, node: formula })
                continue
            }
            const target = ofNode(source, node)
            if (target) return target
            const read = lookups.get(node)
            if (read) waiting.push({ source: sources.get(node.source ?? ''), node: read })
            // The last one is the next one
            for (const result of [...resultsOf(node)].reverse()) {
                waiting.push({ source, node: result })
            }
        }
    }
    for (const { id, col, bucket } of spec.groups ?? []) {
        if (!targets.has(id)) targets.set(id, bucket ? undefined : ofColumn(col))
    }
    return targets
}

/** The parts of a formula that can be its value. */
function resultsOf({ op, args = [], path, record, outer }: SpecNode): readonly SpecNode[] {
    if (path || record || outer) return []
    if (op === 'if') return args.slice(1)
    if (op === 'case') return args.filter((_, i) => i % 2 === 1 || i === args.length - 1)
    return op === 'coalesce' ? args : []
}

function pathTarget(sources: SourceMap, from: Source, path: readonly SpecHop[]): Source {
    let source = from
    for (const step of path) {
        if (!source) return
        if (!step.link) return step.field === 'id' ? source : undefined
        const alias = partOf(source.aliases, step.link) ?? ''
        const link = linkOf(source, step.link) ?? linkOf(source, alias)
        if (link?.cardinality !== 'toOne') return
        source = sources.get(link.target)
    }
    return source
}
