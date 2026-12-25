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
