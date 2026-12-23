import type { SearchRow, SourceRow } from '@tinycld/core/shared/lib/search/types'

/**
 * True puts the rows whose title is exactly the typed text above all others, over all packages. The owner has not
 * decided it yet. With false, the date alone gives the order.
 */
export const EXACT_TITLE_FIRST: boolean = false

export interface PackageRows {
    name: string
    /** The place of the package in the navigation. */
    order: number
    rows: readonly SourceRow[]
}

const sameText = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The rows of all packages in one order: from new to old, and the rows with no date last. For the same date, the order
 * of the package decides, then the title, then the id. With `exactTitle`, the rows with that title go before the others.
 */
export function mergeRows(parts: readonly PackageRows[], exactTitle?: string): SearchRow[] {
    const wanted = exactTitle === undefined ? undefined : sameText(exactTitle)
    const entries = parts.flatMap(({ name, order, rows }) =>
        rows.map(row => ({
            order,
            at: row.at ?? Number.NEGATIVE_INFINITY,
            isExact: wanted !== undefined && sameText(row.title) === wanted,
            row: { ...row, package: name },
        }))
    )
    entries.sort((a, b) => {
        if (a.isExact !== b.isExact) return a.isExact ? -1 : 1
        // Not `b.at - a.at`: that is NaN for two rows with no date
        if (a.at !== b.at) return a.at > b.at ? -1 : 1
        return (
            a.order - b.order ||
            a.row.title.localeCompare(b.row.title) ||
            a.row.id.localeCompare(b.row.id)
        )
    })
    return entries.map(({ row }) => row)
}
