import type { ReportSpec, SpecColumn, SpecHop, SpecNode } from './schema'
import { fieldOf, linkOf, type SourceDefinition, type SourceMap } from './sources'
import { formulasOf } from './walk'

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
        const aliases = source.aliases ?? {}
        const to = Object.hasOwn(aliases, key) ? aliases[key] : undefined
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

    const formula = (source: Source, node: SpecNode) => {
        path(base, node.outer)
        const read = lookups.get(node)
        if (node.op === 'lookup') {
            const looked = sources.get(node.source ?? '')
            if (read) formula(looked, read)
            if (node.where) formula(looked, node.where)
            return
        }
        path(node.record ? targets.get(node.record) : source, node.path)
        for (const arg of node.args ?? []) formula(source, arg)
        const end = path(source, node.link)
        if (node.where) formula(end, node.where)
    }

    for (const { node, part, of = '' } of formulasOf(spec)) {
        if (part === 'fill') formula(targets.get(of), node)
        else formula(part === 'options' ? sources.get(of) : base, node)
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

    const ofColumn = (column: SpecColumn | undefined, seen: Set<string>): Source => {
        if (!column || seen.has(column.id)) return
        seen.add(column.id)
        if (column.path) return pathTarget(sources, base, column.path)
        return column.formula && ofNode(base, column.formula, seen)
    }
    const firstOf = (source: Source, nodes: readonly SpecNode[], seen: Set<string>): Source => {
        for (const node of nodes) {
            const target = ofNode(source, node, seen)
            if (target) return target
        }
    }
    const ofNode = (source: Source, node: SpecNode, seen: Set<string>): Source => {
        const { op, args = [] } = node
        if (node.record) return pathTarget(sources, targets.get(node.record), node.path ?? [])
        if (node.outer) return pathTarget(sources, base, node.outer)
        if (node.path) return pathTarget(sources, source, node.path)
        if (node.col) return ofColumn(columns.get(node.col), seen)
        if (op === 'lookup') {
            const read = lookups.get(node)
            return read && ofNode(sources.get(node.source ?? ''), read, seen)
        }
        if (op === 'if') return firstOf(source, args.slice(1), seen)
        if (op === 'case') {
            const results = args.filter((_, i) => i % 2 === 1 || i === args.length - 1)
            return firstOf(source, results, seen)
        }
        if (op === 'coalesce') return firstOf(source, args, seen)
    }
    for (const { id, col, bucket } of spec.groups ?? []) {
        if (targets.has(id)) continue
        targets.set(id, bucket ? undefined : ofColumn(columns.get(col), new Set()))
    }
    return targets
}

function pathTarget(sources: SourceMap, from: Source, path: readonly SpecHop[]): Source {
    let source = from
    for (const step of path) {
        if (!source) return
        if (!step.link) return step.field === 'id' ? source : undefined
        const link = linkOf(source, step.link) ?? linkOf(source, source.aliases?.[step.link] ?? '')
        if (link?.cardinality !== 'toOne') return
        source = sources.get(link.target)
    }
    return source
}
