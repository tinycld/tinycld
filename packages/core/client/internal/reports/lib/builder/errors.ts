import { extractValidationErrors } from '@tinycld/core/client/lib/errors'
import type { Problem } from '@tinycld/core/shared/internal/reports/types'

// The server answers a refused save or draft run with problems keyed by spec path
// (`columns.0.id`). The builder shows each under the section it is about (R17).

export type BuilderSection =
    | 'details'
    | 'columns'
    | 'filter'
    | 'group'
    | 'pivot'
    | 'layout'
    | 'arrange'

// The order of the sections in the builder
const SECTION_ORDER: readonly BuilderSection[] = [
    'details',
    'columns',
    'filter',
    'group',
    'pivot',
    'layout',
    'arrange',
]

/** Where a refused submit goes: the first section with an error, and its field that can take the focus. */
export interface Refused {
    section: BuilderSection
    field?: 'title' | 'description'
}

/** `errors` is the form's: keyed by the names of the draft. */
export function firstRefused(errors: object): Refused | null {
    const paths = Object.entries(errors).flatMap(([name, error]) => {
        // The draft names these two otherwise than the spec, or has both halves of one name
        if (name === 'detailLabel') return ['detail']
        if (name === 'display') return Object.keys(error).map(part => `display.${part}.`)
        return [name]
    })
    const refused = new Set(paths.map(sectionOf))
    const section = SECTION_ORDER.find(item => refused.has(item))
    if (!section) return null
    const field = (['title', 'description'] as const).find(name => name in errors)
    return field ? { section, field } : { section }
}

export function sectionOf(specPath: string): BuilderSection {
    const head = specPath.split('.')[0]
    // The row label is set under the columns.
    if (head === 'columns' || head === 'detail') return 'columns'
    if (head === 'filter' || head === 'params') return 'filter'
    if (head === 'groups' || head === 'sort') return 'group'
    if (head === 'pivot') return 'pivot'
    if (head === 'layout') return 'layout'
    // A column's fit is set on the column; the one-line width and layouts under Arrange.
    if (head === 'display') return specPath.startsWith('display.columns.') ? 'columns' : 'arrange'
    return 'details'
}

/** The problems of a refused save: the server names one field. */
export function problemsFromError(error: unknown): Problem[] {
    const fields = extractValidationErrors(error) ?? {}
    return Object.entries(fields)
        .map(([path, message]) => ({ path, code: '', message }))
        .sort((a, b) => a.path.localeCompare(b.path))
}

export function problemsFor(section: BuilderSection, problems: readonly Problem[]): Problem[] {
    return problems.filter(problem => sectionOf(problem.path) === section)
}
