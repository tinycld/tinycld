import type { Problems } from './problems'
import { DISPLAY_WIDTHS, type ReportSpec } from './schema'

export const MOST_COLUMNS = 100
const MOST_GROUPS = 6
const MOST_SORTS = 10
const MOST_PARAMS = 20
const MOST_ITEMS = 200

export const COLUMN_COUNT = `a report has 1 to ${MOST_COLUMNS} columns`

/**
 * Says if a list of the definition is too long. The later checks compare the parts with each other, so their time grows
 * with one count multiplied by another. Nothing more is checked in a definition with thousands of groups.
 */
export function hasTooMany(
    { columns, groups = [], sort = [], params = [], layout = [], display }: ReportSpec,
    problems: Problems
): boolean {
    const { layouts = [] } = display ?? {}
    const lists: [path: string, count: number, most: number, message: string][] = [
        ['columns', columns.length, MOST_COLUMNS, COLUMN_COUNT],
        ['groups', groups.length, MOST_GROUPS, `a report has at most ${MOST_GROUPS} group levels`],
        ['sort', sort.length, MOST_SORTS, `a report sorts by at most ${MOST_SORTS} columns`],
        ['params', params.length, MOST_PARAMS, `a report has at most ${MOST_PARAMS} params`],
        ['layout', layout.length, MOST_ITEMS, `a layout has at most ${MOST_ITEMS} items`],
        [
            'display.layouts',
            layouts.length,
            DISPLAY_WIDTHS.length,
            `a report has at most ${DISPLAY_WIDTHS.length} display layouts, one per width`,
        ],
    ]
    const long = lists.filter(([, count, most]) => count > most)
    for (const [path, , , message] of long) problems.bad(path, message)
    return long.length > 0
}
