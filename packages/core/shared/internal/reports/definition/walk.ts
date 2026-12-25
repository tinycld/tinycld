import type { ReportSpec, SpecNode } from './schema'

/** Which part of the definition a formula is. */
export type FormulaPart =
    | 'filter'
    | 'column'
    | 'rollup'
    | 'tone'
    | 'heading'
    | 'showWhen'
    | 'drill'
    | 'sort'
    | 'label'
    | 'condition'
    | 'fill'
    | 'labelValue'
    | 'opening'
    | 'detail'
    | 'layout'
    | 'header'
    | 'options'

export interface Formula {
    node: SpecNode
    at: string
    part: FormulaPart
    /** The group whose records a fill reads, or the source that the options of a param read. */
    of?: string
}

/** The keys in their order, so one definition always gives the same first problem. */
export const sorted = <T>(parts: Readonly<Record<string, T>> = {}) =>
    Object.entries(parts).sort(([a], [b]) => (a < b ? -1 : 1))

/** The part that the definition itself gives an id. An object also has `constructor` and other parts that nobody gave it. */
export const partOf = <T>(parts: Readonly<Record<string, T>> | undefined, id: string) =>
    parts && Object.hasOwn(parts, id) ? parts[id] : undefined

type DrillValues = NonNullable<NonNullable<ReportSpec['columns'][number]['drill']>['pivotCells']>

/** Each formula of the definition: the one list, so no check leaves a part out. */
export function formulasOf(spec: ReportSpec): Formula[] {
    const found: Formula[] = []
    const add = (part: FormulaPart, at: string, node: SpecNode | undefined, of?: string) => {
        if (node) found.push({ node, at, part, of })
    }
    const addDrill = (values: DrillValues | undefined, at: string) => {
        for (const [id, value] of sorted(values)) {
            if ('range' in value) {
                add('drill', `${at}.${id}.from`, value.range.from)
                add('drill', `${at}.${id}.to`, value.range.to)
            } else if ('group' in value) add('drill', `${at}.${id}.group`, value.group)
            else if (!isCopy(value)) add('drill', `${at}.${id}`, value)
        }
    }
    add('filter', 'filter', spec.filter)
    for (const [i, column] of spec.columns.entries()) {
        const at = `columns.${i}`
        add('column', `${at}.formula`, column.formula)
        add('rollup', `${at}.rollup`, column.rollup)
        add('tone', `${at}.tone.when`, column.tone?.when)
        add('heading', `${at}.heading`, column.heading)
        add('showWhen', `${at}.showWhen`, column.showWhen)
        for (const [id, values] of sorted(column.drill?.levels)) {
            addDrill(values, `${at}.drill.levels.${id}`)
        }
        addDrill(column.drill?.pivotCells, `${at}.drill.pivotCells`)
    }
    for (const [i, { formula }] of (spec.sort ?? []).entries()) {
        add('sort', `sort.${i}.formula`, formula)
    }
    for (const [i, group] of (spec.groups ?? []).entries()) {
        const at = `groups.${i}`
        add('label', `${at}.label`, group.label)
        add('condition', `${at}.having`, group.having)
        add('condition', `${at}.inline`, group.inline)
        add('condition', `${at}.muted`, group.muted)
        add('fill', `${at}.fill.where`, group.fill?.where, group.id)
        add('labelValue', `${at}.opening.labelValue`, group.opening?.labelValue)
        for (const [id, cell] of sorted(group.opening?.cells)) {
            add('opening', `${at}.opening.cells.${id}`, cell)
        }
    }
    for (const [i, item] of (spec.layout ?? []).entries()) {
        add('layout', `layout.${i}.formula`, item.formula)
        for (const [id, cell] of sorted(item.cells)) add('layout', `layout.${i}.cells.${id}`, cell)
    }
    add('detail', 'detail.label', spec.detail?.label)
    add('detail', 'detail.open', spec.detail?.open)
    for (const [i, { value }] of (spec.header ?? []).entries()) {
        add('header', `header.${i}.value`, value)
    }
    for (const [i, { optionsFrom }] of (spec.params ?? []).entries()) {
        const at = `params.${i}.optionsFrom`
        add('options', `${at}.where`, optionsFrom?.where, optionsFrom?.source)
        add('options', `${at}.labelFormula`, optionsFrom?.labelFormula, optionsFrom?.source)
    }
    return found
}

/** A drill value of only a param copies its value. It is not a formula. */
export const isCopy = (value: SpecNode): value is { param: string } =>
    value.param !== undefined && Object.keys(value).length === 1

/** Each node of a formula, with the value and the condition of its lookups. */
export function walk(
    node: SpecNode,
    at: string,
    lookups: ReadonlyMap<SpecNode, SpecNode>,
    visit: (node: SpecNode, at: string) => void
) {
    visit(node, at)
    for (const [i, arg] of (node.args ?? []).entries()) {
        walk(arg, `${at}.args.${i}`, lookups, visit)
    }
    if (node.where) walk(node.where, `${at}.where`, lookups, visit)
    const read = lookups.get(node)
    if (read) walk(read, `${at}.value`, lookups, visit)
}

export const someNode = (node: SpecNode, test: (node: SpecNode) => boolean): boolean =>
    test(node) ||
    (node.args ?? []).some(arg => someNode(arg, test)) ||
    (node.where !== undefined && someNode(node.where, test))
