import type { Problem } from '@tinycld/core/shared/internal/reports/types'

// A refused definition has problems keyed by their path in it (`columns.0.id`). Each names the part it is about
// ("Column 3: …") (R17).

const PART_NAMES: Record<string, string> = {
    columns: 'Column',
    groups: 'Group',
    sort: 'Sort',
    layout: 'Layout item',
    params: 'Asked value',
    display: 'Arrangement',
}

export function describeProblem(problem: Problem): string {
    const parts = problem.path.split('.')
    // display.columns.<col>.<setting> names its column by id; display.oneLine is the one-line width.
    if (parts[0] === 'display' && parts[1] === 'columns' && parts[2])
        return `Column ${parts[2]}: ${problem.message}`
    if (parts[0] === 'display' && parts[1] === 'oneLine') return `One line: ${problem.message}`
    // A display problem is about one of its layouts: display.layouts.<n>.
    const [head, index] = parts[0] === 'display' ? [parts[0], parts[2]] : parts
    const name = head ? PART_NAMES[head] : undefined
    if (name && index !== undefined && /^\d+$/.test(index))
        return `${name} ${Number(index) + 1}: ${problem.message}`
    if (head === 'filter') return `Filter: ${problem.message}`
    if (head === 'pivot') return `Pivot: ${problem.message}`
    if (head === 'detail') return `Row label: ${problem.message}`
    return problem.message
}
