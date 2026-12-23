import type { SearchRow } from '@tinycld/core/shared/lib/search/types'

/** A package that has a search. */
export interface SearchPackage {
    name: string
    label: string
    icon: string
    /** The place of the package in the navigation. */
    order: number
}

export interface SearchSection {
    /** The heading of a package. Not there for a flat list. */
    title?: string
    /** The name of the Lucide icon of the heading. */
    icon?: string
    /** Whether each row shows its package. */
    showBadges: boolean
    rows: SearchRow[]
}

/**
 * Puts the rows in sections. It never changes their order: `orderedRows` has the one of `mergeRows`.
 *
 * With no chip, the list is flat: the user does not know where the record is, so the first row must be the first of all
 * packages. With two chips or more, each package has its own section, in the order of the packages.
 */
export function buildSections(
    rowsByPackage: Record<string, SearchRow[]>,
    packages: readonly SearchPackage[],
    chips: readonly string[],
    orderedRows: SearchRow[]
): SearchSection[] {
    if (chips.length >= 2) {
        const sections: SearchSection[] = []
        for (const { name, label, icon } of [...packages].sort((a, b) => a.order - b.order)) {
            if (!chips.includes(name)) continue
            const rows = rowsByPackage[name] ?? []
            if (rows.length === 0) continue
            sections.push({ title: label, icon, showBadges: false, rows })
        }
        return sections
    }

    if (orderedRows.length === 0) return []

    // With one chip, a badge on each row would only repeat the chip
    return [{ showBadges: chips.length === 0, rows: orderedRows }]
}
