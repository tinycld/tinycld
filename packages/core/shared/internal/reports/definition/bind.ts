import { bindColumns } from './bind-columns'
import { bindDrills } from './bind-drills'
import { bindBlankLevels, bindGroups, bindPivot, bindSort, countOf } from './bind-groups'
import { bindDisplay, bindLayout, bindSectionPercents } from './bind-layout'
import type { Binding, ShippedReports } from './binding'
import { checkParamDefs, MOST_LABEL } from './params'
import { bindPath, readSource, shownType } from './paths'
import type { OptionsPlan, Plan } from './plan'
import type { Problems } from './problems'
import {
    LABEL_VALUE_TOKEN,
    type OptionsFrom,
    type ParamDef,
    type ReportSpec,
    type SpecHop,
    type SpecNode,
} from './schema'
import { checkSizes } from './sizes'
import type { SourceDefinition, SourceMap } from './sources'
import { characters } from './text'
import { formulasOf, walk } from './walk'

function bindHeader({ plan, problems }: Binding) {
    for (const [i, { text }] of (plan.spec.header ?? []).entries()) {
        const at = `header.${i}.text`
        if (countOf(text, LABEL_VALUE_TOKEN) !== 1) {
            problems.bad(
                at,
                `a header line writes its value with ${LABEL_VALUE_TOKEN} exactly once`
            )
        } else if (characters(text) > MOST_LABEL) {
            problems.bad(at, `a header line has at most ${MOST_LABEL} characters`)
        }
    }
}

function bindOptions(binding: Binding, def: ParamDef, from: OptionsFrom, at: string) {
    const { plan, problems } = binding
    const source = readSource(plan, from.source)
    if (!source) {
        problems.missing(
            `${at}.source`,
            'unknown_source',
            `the source "${from.source}" does not exist`
        )
        return
    }
    const follow = (path: readonly SpecHop[] | undefined, part: string) =>
        path && problems.keep(() => bindPath(plan, source, path, `${at}.${part}`))
    const value = follow(from.value, 'value')
    const label = follow(from.label, 'label')
    // An empty list is no order
    const order = follow(from.order?.length ? from.order : undefined, 'order')
    const group = follow(from.group, 'group')
    let groupOrder: OptionsPlan['groupOrder'] = { by: 'label' }
    if (group && from.groupOrder?.by === 'declared') {
        if (group.field.type === 'select') groupOrder = { by: 'declared' }
        else problems.bad(`${at}.groupOrder`, 'declared order needs a select group field')
    }
    if (group && from.groupOrder?.by === 'path') {
        const path = follow(from.groupOrder.path, 'groupOrder.path')
        if (path) groupOrder = { by: 'path', path }
    }
    if (from.natural && label && shownType(label) !== 'text') {
        problems.bad(`${at}.natural`, 'natural order is for a text label')
    }
    if (!value || (!label && !from.labelFormula)) return
    plan.options.set(def.id, { def, from, at, source, value, label, group, order, groupOrder })
}

function bindDetail({ plan, problems }: Binding) {
    const { detail, pivot } = plan.spec
    if (!detail) return
    if (!detail.label && !detail.open) problems.bad('detail', 'detail has a label or an open')
    if (!pivot) return
    if (detail.label) problems.bad('detail.label', 'a pivot report has no detail rows to label')
    if (detail.open) problems.bad('detail.open', 'a pivot report has no detail rows to open')
}

/** Replaces the names of a definition by what they name, and checks what the parts say about each other. */
export function bind(
    spec: ReportSpec,
    base: SourceDefinition,
    sources: SourceMap,
    lookups: Map<SpecNode, SpecNode>,
    shipped: ShippedReports,
    problems: Problems
): Plan {
    const plan: Plan = {
        spec,
        sources,
        base,
        columns: [],
        byId: new Map(),
        groups: [],
        sort: [],
        nest: [],
        options: new Map(),
        derived: new Set(),
        percents: new Map(),
        drills: [],
        usedSources: new Set([base]),
        lookups,
        detailTypes: new Map(),
        levelTypes: new Map(),
    }
    const binding: Binding = { plan, problems, shipped }
    problems.keep(() => checkParamDefs(spec.params ?? []))
    bindHeader(binding)
    for (const [i, def] of (spec.params ?? []).entries()) {
        if (def.type !== 'choice' || !def.optionsFrom) continue
        bindOptions(binding, def, def.optionsFrom, `params.${i}.optionsFrom`)
    }
    bindColumns(binding)
    for (const { node, at } of formulasOf(spec)) {
        walk(node, at, lookups, ({ op, source }) => {
            if (op === 'lookup' && source) readSource(plan, source)
        })
    }
    bindSort(binding)
    bindGroups(binding)
    // It needs the columns of the groups
    checkSizes(binding)
    bindPivot(binding)
    bindBlankLevels(binding)
    bindLayout(binding)
    bindSectionPercents(binding)
    bindDrills(binding)
    bindDetail(binding)
    bindDisplay(binding)
    return plan
}
