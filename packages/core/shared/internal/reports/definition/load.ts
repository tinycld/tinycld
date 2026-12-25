import { type Alias, replaceAliases } from './aliases'
import { bind } from './bind'
import type { ShippedReports } from './binding'
import { checkTypes } from './check'
import { hasTooMany } from './counts'
import { readForm } from './form'
import { readLookups } from './lookups'
import type { Plan } from './plan'
import { Problems, type Refusal } from './problems'
import type { ReportSpec } from './schema'
import type { SourceMap } from './sources'

export type { ShippedReports } from './binding'

/** A definition that the engine can run. */
export interface LoadedSpec {
    /** The definition with the present names of the fields and the links, and without its `null` parts. */
    definition: ReportSpec
    /** The names that were old. */
    aliased: Alias[]
    /** The definition with each name replaced by what it names. */
    plan: Plan
}

const NO_REPORTS: ShippedReports = new Map()

/**
 * Reads the definition of a report. This is the one way from an unknown value to a definition: each check that needs no row
 * is here. `shipped` has the params of the reports that a drill can open.
 */
export function loadSpec(
    input: unknown,
    sources: SourceMap,
    shipped: ShippedReports = NO_REPORTS
): { spec: LoadedSpec } | { refusal: Refusal } {
    const form = readForm(input)
    if ('refusal' in form) return form
    const definition = form.spec
    const problems = new Problems()
    const base = sources.get(definition.source)
    if (!base) {
        problems.missing(
            'source',
            'unknown_source',
            `the source "${definition.source}" does not exist`
        )
    }
    const isTooLong = hasTooMany(definition, problems)
    const lookups = base && !isTooLong ? readLookups(definition, problems) : undefined
    const aliased = lookups ? replaceAliases(definition, sources, lookups) : []
    const plan = base && lookups && bind(definition, base, sources, lookups, shipped, problems)
    const refusal = problems.refusal()
    if (refusal) return { refusal }
    if (!plan) throw new Error('a definition with no plan was not refused')
    problems.keep(() => checkTypes(plan))
    const typeRefusal = problems.refusal()
    return typeRefusal ? { refusal: typeRefusal } : { spec: { definition, aliased, plan } }
}
