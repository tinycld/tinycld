import type { Aggregate, FieldType } from '@tinycld/core/shared/internal/reports/types'
import type { BoundPath, Hop } from './plan'
import { Refused } from './problems'
import type { SpecHop } from './schema'
import { fieldOf, linkOf, type SourceDefinition, type SourceField, type SourceMap } from './sources'

const MOST_LINKS = 4

/** `column`: a toMany link needs a mode. `value`: a filter, a formula or a pivot, with no toMany link. `links`: an `exists`. */
type PathKind = 'column' | 'value'

/** The sources, and those that the definition reads. */
export interface Reader {
    sources: SourceMap
    read: Set<SourceDefinition>
}

export function readSource({ sources, read }: Reader, key: string): SourceDefinition | undefined {
    const source = sources.get(key)
    if (source) read.add(source)
    return source
}

function followLink(reader: Reader, from: SourceDefinition, step: SpecHop, at: string): Hop {
    const key = step.link ?? ''
    const link = linkOf(from, key)
    if (!link) {
        throw new Refused(
            `${at}.link`,
            `the source "${from.key}" has no link "${key}"`,
            'unknown_link'
        )
    }
    const to = readSource(reader, link.target)
    if (!to) {
        throw new Refused(
            `${at}.link`,
            `the link "${key}" leads to the source "${link.target}", which does not exist`,
            'unknown_source'
        )
    }
    return { link, from, to, mode: step.mode, required: step.with === 'required' }
}

function modeProblem(
    hop: Hop,
    kind: PathKind | 'links',
    aggregate: Aggregate | undefined,
    before: readonly Hop[]
): string | null {
    const isToMany = hop.link.cardinality === 'toMany'
    if (hop.mode) {
        if (kind !== 'column') return "mode belongs to a column's to-many link"
        if (!isToMany) return 'mode is for a to-many link'
        if (hop.mode === 'nest' && hop.required) {
            return 'child rows show the linked rows there are; with does not apply'
        }
    }
    if (!isToMany || kind === 'links') return null
    if (kind === 'value')
        return 'a value reads a to-many link only through exists or a total column'
    if (!hop.mode) {
        return aggregate
            ? `a ${aggregate} across a to-many link would double-count: add the link as a total (mode aggregate)`
            : 'a to-many link needs mode aggregate or nest'
    }
    if (before.some(one => one.mode === 'aggregate')) return 'a total crosses one to-many link'
    if (hop.mode === 'aggregate' && before.some(one => one.mode === 'nest')) {
        return 'a path either totals or nests a to-many link, not both'
    }
    return null
}

function follow(
    reader: Reader,
    from: SourceDefinition,
    step: SpecHop,
    at: string,
    kind: PathKind | 'links',
    aggregate: Aggregate | undefined,
    hops: Hop[]
) {
    if (hops.length === MOST_LINKS) {
        throw new Refused(at, `a path follows at most ${MOST_LINKS} links`)
    }
    const hop = followLink(reader, from, step, at)
    if (kind === 'links' && step.with) {
        throw new Refused(at, 'with does not apply to an exists link')
    }
    const problem = modeProblem(hop, kind, aggregate, hops)
    if (problem) throw new Refused(at, problem)
    hops.push(hop)
    return hop.to
}

const isOneStep = (step: SpecHop) => !step.link !== !step.field

/** The links of an `exists`. */
export function bindLinks(
    reader: Reader,
    from: SourceDefinition,
    path: readonly SpecHop[],
    at: string
): { hops: Hop[]; end: SourceDefinition } {
    if (path.length === 0) throw new Refused(at, 'a path has at least one step')
    const hops: Hop[] = []
    let source = from
    for (const [i, step] of path.entries()) {
        const stepAt = `${at}.${i}`
        if (!isOneStep(step)) throw new Refused(stepAt, 'a step is a link or a field')
        if (step.field) {
            throw new Refused(
                stepAt,
                'a field is the last step of a path; an exists path has links only'
            )
        }
        source = follow(reader, source, step, stepAt, 'links', undefined, hops)
    }
    return { hops, end: source }
}

/** Follows a path to its field. A path that ends with a link gives the id of the linked record. */
export function bindPath(
    reader: Reader,
    from: SourceDefinition,
    path: readonly SpecHop[],
    at: string,
    kind: PathKind = 'value',
    aggregate?: Aggregate
): BoundPath {
    if (path.length === 0) throw new Refused(at, 'a path has at least one step')
    const hops: Hop[] = []
    let source = from
    for (const [i, step] of path.entries()) {
        const stepAt = `${at}.${i}`
        if (!isOneStep(step)) throw new Refused(stepAt, 'a step is a link or a field')
        if (!step.field) {
            source = follow(reader, source, step, stepAt, kind, aggregate, hops)
            continue
        }
        if (i < path.length - 1) {
            throw new Refused(
                stepAt,
                'a field is the last step of a path; an exists path has links only'
            )
        }
        const field = requireField(source, step.field, `${stepAt}.field`)
        if (step.mode || step.with) {
            throw new Refused(stepAt, 'mode and with belong to a link step')
        }
        const target = field.key === 'id' ? source : undefined
        return { hops, field, source, target, endsAtLink: false }
    }
    if (hops.at(-1)?.link.cardinality !== 'toOne') {
        throw new Refused(at, 'a path ends with a field, or with a link to one row')
    }
    const field = requireField(source, 'id', at)
    return { hops, field, source, target: source, endsAtLink: true }
}

export function requireField(source: SourceDefinition, key: string, at: string) {
    const field = fieldOf(source, key)
    if (field) return field
    throw new Refused(at, `the source "${source.key}" has no field "${key}"`, 'unknown_field')
}

/** The field that shows a record. An id is not a text for a reader. */
export function checkLabelField(target: SourceDefinition, key: string, at: string) {
    if (requireField(target, key, at).type !== 'relation') return
    throw new Refused(
        at,
        `"${key}" is a record id or a link, which would show an id; name a field with a text`
    )
}

/** The field that shows a record: the chosen one, else the first text field, else the first other field with a text. */
export function labelFieldOf(source: SourceDefinition, chosen?: string): SourceField | undefined {
    if (chosen) return fieldOf(source, chosen)
    return (
        source.fields.find(field => field.type === 'text') ??
        source.fields.find(field => field.type !== 'relation')
    )
}

/** The type of the text or the figure that a reader sees for a path: for a link, the label of its record. */
export function shownType({ target, field }: BoundPath): FieldType {
    const shown = target && field.type === 'relation' ? labelFieldOf(target) : field
    return !shown || shown.type === 'select' ? 'text' : shown.type
}
